import { spawnSync } from "child_process";
import type { Finding, ReviewReport, Severity } from "./review-schema.js";

export type GhRunner = (args: string[], opts?: { input?: string }) => Promise<{ stdout: string; stderr: string }>;

// Uses an argv array (never a shell string) so finding text containing
// shell metacharacters can never be interpreted by a shell.
export const realGhRunner: GhRunner = async (args, opts) => {
  const result = spawnSync("gh", args, {
    input: opts?.input,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

export type PostCommentOptions = {
  owner: string;
  repo: string;
  prNumber: number;
  report: ReviewReport;
  postSeverities: Set<Severity>;
  gh?: GhRunner;
};

function marker(prNumber: number): string {
  return `<!-- vette-review:pr-${prNumber} -->`;
}

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "🔴 Critical",
  "non-critical": "🟡 Non-critical",
};

export function renderCommentBody(prNumber: number, report: ReviewReport, postSeverities: Set<Severity>): string {
  const findings = report.findings.filter((f) => postSeverities.has(f.severity));
  const criticalCount = report.findings.filter((f) => f.severity === "critical").length;
  const nonCriticalCount = report.findings.filter((f) => f.severity === "non-critical").length;

  const lines: string[] = [];
  lines.push(marker(prNumber));
  lines.push("## Automated review (vette)");
  lines.push("");

  if (report.findings.length === 0) {
    lines.push("**Summary:** No issues found in this diff.");
  } else {
    lines.push(`**Summary:** Found ${criticalCount} critical and ${nonCriticalCount} non-critical issue(s) in this diff.`);
  }
  if (report.summary) {
    lines.push("");
    lines.push(report.summary);
  }

  for (const finding of findings) {
    lines.push("");
    lines.push("---");
    lines.push("");
    const location = finding.file ? `\`${finding.file}${finding.line ? `:${finding.line}` : ""}\`` : "general";
    lines.push(`### ${SEVERITY_LABEL[finding.severity]} — ${location}`);
    lines.push(finding.comment);
    lines.push("");
    lines.push(`**Suggested test:** \`${finding.test.testName}\``);
    lines.push(
      finding.test.status === "executed"
        ? `_Status: executed via \`${finding.test.command}\`_`
        : "_Status: suggested (not executed)_",
    );
    lines.push("");
    lines.push("```ts");
    lines.push(finding.test.testCode);
    lines.push("```");

    if (finding.test.status === "executed" && finding.test.outputExcerpt) {
      lines.push("");
      lines.push("<details><summary>Test output</summary>");
      lines.push("");
      lines.push("```");
      lines.push(finding.test.outputExcerpt);
      lines.push("```");
      lines.push("");
      lines.push("</details>");
    }
  }

  lines.push("");
  lines.push("---");
  lines.push("*Posted by vette-review · updated automatically on new commits to this PR*");

  return lines.join("\n");
}

type ExistingComment = { id: number; body: string };

async function findExistingComment(
  gh: GhRunner,
  owner: string,
  repo: string,
  prNumber: number,
): Promise<ExistingComment | null> {
  // Not paginated: v1 assumes PR comment counts stay well under gh's default
  // single-page limit (100), since this tool only ever creates one marked
  // comment per PR. Revisit if that assumption stops holding.
  const { stdout } = await gh([
    "api",
    `repos/${owner}/${repo}/issues/${prNumber}/comments`,
    "-q",
    ".[] | {id, body} | tojson",
  ]);

  const marker_ = marker(prNumber);
  const lines = stdout
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    try {
      const parsed = JSON.parse(line) as ExistingComment;
      if (typeof parsed.body === "string" && parsed.body.includes(marker_)) {
        return parsed;
      }
    } catch {
      // skip malformed lines rather than fail the whole lookup
    }
  }
  return null;
}

export async function postOrUpdateReviewComment(options: PostCommentOptions): Promise<{ action: "created" | "updated" }> {
  const gh = options.gh ?? realGhRunner;
  const body = renderCommentBody(options.prNumber, options.report, options.postSeverities);

  const existing = await findExistingComment(gh, options.owner, options.repo, options.prNumber);

  if (existing) {
    await gh(
      [
        "api",
        "-X",
        "PATCH",
        `repos/${options.owner}/${options.repo}/issues/comments/${existing.id}`,
        "-f",
        `body=@-`,
      ],
      { input: body },
    );
    return { action: "updated" };
  }

  await gh(["pr", "comment", String(options.prNumber), "--repo", `${options.owner}/${options.repo}`, "--body-file", "-"], {
    input: body,
  });
  return { action: "created" };
}
