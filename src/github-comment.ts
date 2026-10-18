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
  if (result.status !== 0) {
    const err = new Error(`gh ${args.join(" ")} exited ${result.status}: ${result.stderr ?? ""}`);
    (err as any).stderr = result.stderr ?? "";
    (err as any).status = result.status;
    throw err;
  }
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
};

export type PostCommentOptions = {
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string;
  report: ReviewReport;
  postSeverities: Set<Severity>;
  gh?: GhRunner;
};

function summaryMarker(prNumber: number): string {
  return `<!-- vette-review:pr-${prNumber} -->`;
}

function inlineMarker(prNumber: number): string {
  return `<!-- vette-review:pr-${prNumber}:inline -->`;
}

const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "🔴 Critical",
  "non-critical": "🟡 Non-critical",
};

function renderFindingBody(finding: Finding): string {
  const lines: string[] = [];
  lines.push(`### ${SEVERITY_LABEL[finding.severity]}`);
  lines.push(finding.comment);
  lines.push("");
  lines.push(`**Suggested test:** \`${finding.test.testName}\``);
  lines.push(
    finding.test.status === "executed"
      ? `_Isolated test adapter: ${finding.test.outcome ?? "executed"} via \`${finding.test.command}\`_`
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

  return lines.join("\n");
}

export function renderCommentBody(
  prNumber: number,
  report: ReviewReport,
  postSeverities: Set<Severity>,
  summaryOnlyFindings: Finding[],
  inlinePostedCount: number,
): string {
  const criticalCount = report.findings.filter((f) => f.severity === "critical").length;
  const nonCriticalCount = report.findings.filter((f) => f.severity === "non-critical").length;
  const findings = summaryOnlyFindings.filter((f) => postSeverities.has(f.severity));

  const lines: string[] = [];
  lines.push(summaryMarker(prNumber));
  lines.push("## Automated review (vette)");
  lines.push("");

  if (report.findings.length === 0) {
    lines.push("**Summary:** No issues found in this diff.");
  } else {
    lines.push(`**Summary:** Found ${criticalCount} critical and ${nonCriticalCount} non-critical issue(s) in this diff.`);
    if (inlinePostedCount > 0) {
      lines.push(`${inlinePostedCount} finding(s) were posted as inline comments on the diff below.`);
    }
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
        ? `_Isolated test adapter: ${finding.test.outcome ?? "executed"} via \`${finding.test.command}\`_`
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

async function listComments(
  gh: GhRunner,
  path: string,
): Promise<ExistingComment[]> {
  // Not paginated: v1 assumes PR comment counts stay well under gh's default
  // single-page limit (100). Revisit if that assumption stops holding.
  const { stdout } = await gh(["api", path, "-q", ".[] | {id, body} | tojson"]);

  const results: ExistingComment[] = [];
  for (const line of stdout.split("\n").map((l) => l.trim()).filter(Boolean)) {
    try {
      results.push(JSON.parse(line) as ExistingComment);
    } catch {
      // skip malformed lines rather than fail the whole lookup
    }
  }
  return results;
}

async function findExistingSummaryComment(
  gh: GhRunner,
  owner: string,
  repo: string,
  prNumber: number,
): Promise<ExistingComment | null> {
  const marker_ = summaryMarker(prNumber);
  const comments = await listComments(gh, `repos/${owner}/${repo}/issues/${prNumber}/comments`);
  return comments.find((c) => typeof c.body === "string" && c.body.includes(marker_)) ?? null;
}

/**
 * Removes every previously-posted vette-review inline comment on this PR so
 * each run starts clean, rather than accumulating duplicates across pushes.
 */
async function clearExistingInlineComments(
  gh: GhRunner,
  owner: string,
  repo: string,
  prNumber: number,
): Promise<void> {
  const marker_ = inlineMarker(prNumber);
  const comments = await listComments(gh, `repos/${owner}/${repo}/pulls/${prNumber}/comments`);
  for (const comment of comments) {
    if (typeof comment.body === "string" && comment.body.includes(marker_)) {
      await gh(["api", "-X", "DELETE", `repos/${owner}/${repo}/pulls/comments/${comment.id}`]);
    }
  }
}

async function postInlineComment(
  gh: GhRunner,
  owner: string,
  repo: string,
  prNumber: number,
  headSha: string,
  finding: Finding & { file: string; line: number },
): Promise<{ posted: boolean }> {
  const body = `${inlineMarker(prNumber)}\n${renderFindingBody(finding)}`;
  try {
    await gh([
      "api",
      `repos/${owner}/${repo}/pulls/${prNumber}/comments`,
      "-F",
      `body=@-`,
      "-f",
      `commit_id=${headSha}`,
      "-f",
      `path=${finding.file}`,
      "-F",
      `line=${finding.line}`,
      "-f",
      "side=RIGHT",
    ], { input: body });
    return { posted: true };
  } catch (err) {
    // Only a diff-placement rejection (the reported line isn't part of the
    // diff hunk GitHub will accept a comment on, HTTP 422) falls back to the
    // summary comment. Any other failure (auth, permissions, rate limit,
    // network) is a real error and must not be silently swallowed as if it
    // were a benign placement mismatch.
    const message = err instanceof Error ? `${err.message} ${(err as any).stderr ?? ""}` : String(err);
    if (message.includes("422")) {
      return { posted: false };
    }
    throw err;
  }
}

export async function postOrUpdateReviewComment(
  options: PostCommentOptions,
): Promise<{ action: "created" | "updated"; inlinePosted: number; summaryOnly: number }> {
  const gh = options.gh ?? realGhRunner;

  const hasLocation = (f: Finding): f is Finding & { file: string; line: number } =>
    Boolean(f.file) && typeof f.line === "number";

  const eligible = options.report.findings
    .filter(hasLocation)
    .filter((f) => options.postSeverities.has(f.severity));
  const noLocation = options.report.findings.filter((f) => !hasLocation(f) && options.postSeverities.has(f.severity));

  await clearExistingInlineComments(gh, options.owner, options.repo, options.prNumber);

  const summaryOnlyFindings: Finding[] = [...noLocation];
  let inlinePosted = 0;
  for (const finding of eligible) {
    const { posted } = await postInlineComment(gh, options.owner, options.repo, options.prNumber, options.headSha, finding);
    if (posted) {
      inlinePosted++;
    } else {
      summaryOnlyFindings.push(finding);
    }
  }

  const body = renderCommentBody(options.prNumber, options.report, options.postSeverities, summaryOnlyFindings, inlinePosted);

  const existing = await findExistingSummaryComment(gh, options.owner, options.repo, options.prNumber);

  if (existing) {
    await gh(
      [
        "api",
        "-X",
        "PATCH",
        `repos/${options.owner}/${options.repo}/issues/comments/${existing.id}`,
        "-F",
        `body=@-`,
      ],
      { input: body },
    );
    return { action: "updated", inlinePosted, summaryOnly: summaryOnlyFindings.length };
  }

  await gh(["pr", "comment", String(options.prNumber), "--repo", `${options.owner}/${options.repo}`, "--body-file", "-"], {
    input: body,
  });
  return { action: "created", inlinePosted, summaryOnly: summaryOnlyFindings.length };
}
