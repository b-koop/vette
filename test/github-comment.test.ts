import { describe, expect, test } from "bun:test";
import { renderCommentBody, postOrUpdateReviewComment, type GhRunner } from "../src/github-comment.js";
import type { Finding, ReviewReport } from "../src/review-schema.js";

const criticalFinding: Finding = {
  severity: "critical",
  comment: "negative quantity is not rejected",
  file: "src/billing/discount.ts",
  line: 47,
  test: {
    status: "executed",
    testName: "rejects negative quantity",
    testCode: "test(...)",
    command: "npm test",
    outputExcerpt: "FAIL discount.test.ts",
  },
};

const generalFinding: Finding = {
  severity: "non-critical",
  comment: "NaN not handled",
  test: {
    status: "suggested",
    testName: "formatCurrency handles NaN",
    testCode: "test(...)",
  },
};

const report: ReviewReport = {
  summary: "one issue found",
  findings: [criticalFinding, generalFinding],
};

describe("renderCommentBody", () => {
  test("includes the PR-scoped marker", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]), [generalFinding], 1);
    expect(body).toContain("<!-- vette-review:pr-42 -->");
  });

  test("only renders findings passed as summaryOnlyFindings, not ones posted inline", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]), [generalFinding], 1);
    expect(body).not.toContain("negative quantity");
    expect(body).toContain("formatCurrency handles NaN");
  });

  test("notes how many findings were posted inline", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]), [generalFinding], 1);
    expect(body).toContain("1 finding(s) were posted as inline comments");
  });

  test("filters summary findings by postSeverities", () => {
    const body = renderCommentBody(42, report, new Set(["critical"]), [generalFinding], 0);
    expect(body).not.toContain("formatCurrency handles NaN");
  });

  test("reports a clean summary when there are no findings", () => {
    const body = renderCommentBody(42, { findings: [] }, new Set(["critical", "non-critical"]), [], 0);
    expect(body).toContain("No issues found");
  });
});

function makeGh(handlers: {
  onListIssueComments?: () => { stdout: string; stderr: string };
  onListReviewComments?: () => { stdout: string; stderr: string };
  onInlinePost?: (args: string[], input?: string) => { stdout: string; stderr: string } | Error;
  onDelete?: (args: string[]) => void;
  calls: { args: string[]; input?: string }[];
}): GhRunner {
  return async (args, opts) => {
    handlers.calls.push({ args, input: opts?.input });

    if (args[0] === "api" && args[1]?.includes("/issues/") && args[1]?.includes("/comments") && !args.includes("-X")) {
      return handlers.onListIssueComments?.() ?? { stdout: "", stderr: "" };
    }
    if (args[0] === "api" && args[1]?.includes("/pulls/") && args[1]?.endsWith("/comments") && !args.includes("-F")) {
      return handlers.onListReviewComments?.() ?? { stdout: "", stderr: "" };
    }
    if (args[0] === "api" && args.includes("-F")) {
      const result = handlers.onInlinePost?.(args, opts?.input) ?? { stdout: "", stderr: "" };
      if (result instanceof Error) throw result;
      return result;
    }
    if (args[0] === "api" && args.includes("DELETE")) {
      handlers.onDelete?.(args);
      return { stdout: "", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  };
}

describe("postOrUpdateReviewComment", () => {
  test("posts eligible findings inline and puts the rest in the summary", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const gh = makeGh({
      calls,
      onListIssueComments: () => ({ stdout: "", stderr: "" }),
      onListReviewComments: () => ({ stdout: "", stderr: "" }),
      onInlinePost: () => ({ stdout: "{}", stderr: "" }),
    });

    const result = await postOrUpdateReviewComment({
      owner: "acme",
      repo: "widgets",
      prNumber: 7,
      headSha: "deadbeef",
      report,
      postSeverities: new Set(["critical", "non-critical"]),
      gh,
    });

    expect(result.inlinePosted).toBe(1);
    expect(result.summaryOnly).toBe(1);
    expect(result.action).toBe("created");

    const inlineCall = calls.find((c) => c.args.includes("-F"));
    expect(inlineCall?.args).toContain("path=src/billing/discount.ts");
    expect(inlineCall?.args).toContain("line=47");
    expect(inlineCall?.args).toContain("commit_id=deadbeef");
    expect(inlineCall?.input).toContain("negative quantity");

    const summaryCall = calls.find((c) => c.args[0] === "pr" && c.args[1] === "comment");
    expect(summaryCall?.input).toContain("formatCurrency handles NaN");
    expect(summaryCall?.input).not.toContain("negative quantity");
  });

  test("falls back a finding to the summary when GitHub rejects the inline placement", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const gh = makeGh({
      calls,
      onListIssueComments: () => ({ stdout: "", stderr: "" }),
      onListReviewComments: () => ({ stdout: "", stderr: "" }),
      onInlinePost: () => new Error("422 line is not part of the diff"),
    });

    const result = await postOrUpdateReviewComment({
      owner: "acme",
      repo: "widgets",
      prNumber: 7,
      headSha: "deadbeef",
      report,
      postSeverities: new Set(["critical", "non-critical"]),
      gh,
    });

    expect(result.inlinePosted).toBe(0);
    expect(result.summaryOnly).toBe(2);

    const summaryCall = calls.find((c) => c.args[0] === "pr" && c.args[1] === "comment");
    expect(summaryCall?.input).toContain("negative quantity");
  });

  test("clears previously posted inline comments before posting new ones", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const deleted: string[] = [];
    const gh = makeGh({
      calls,
      onListIssueComments: () => ({ stdout: "", stderr: "" }),
      onListReviewComments: () => ({
        stdout: JSON.stringify({ id: 555, body: "<!-- vette-review:pr-7:inline -->\nold" }) + "\n",
        stderr: "",
      }),
      onInlinePost: () => ({ stdout: "{}", stderr: "" }),
      onDelete: (args) => deleted.push(args.join(" ")),
    });

    await postOrUpdateReviewComment({
      owner: "acme",
      repo: "widgets",
      prNumber: 7,
      headSha: "deadbeef",
      report,
      postSeverities: new Set(["critical", "non-critical"]),
      gh,
    });

    expect(deleted.some((d) => d.includes("pulls/comments/555"))).toBe(true);
  });

  test("updates the existing marked summary comment instead of creating a duplicate", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const gh = makeGh({
      calls,
      onListIssueComments: () => ({
        stdout: JSON.stringify({ id: 999, body: "<!-- vette-review:pr-7 -->\nold body" }) + "\n",
        stderr: "",
      }),
      onListReviewComments: () => ({ stdout: "", stderr: "" }),
      onInlinePost: () => ({ stdout: "{}", stderr: "" }),
    });

    const result = await postOrUpdateReviewComment({
      owner: "acme",
      repo: "widgets",
      prNumber: 7,
      headSha: "deadbeef",
      report,
      postSeverities: new Set(["critical", "non-critical"]),
      gh,
    });

    expect(result.action).toBe("updated");
    const patchCall = calls.find((c) => c.args.includes("PATCH"));
    expect(patchCall).toBeTruthy();
    expect(patchCall?.args).toContain("repos/acme/widgets/issues/comments/999");
    const createCall = calls.find((c) => c.args[0] === "pr" && c.args[1] === "comment");
    expect(createCall).toBeFalsy();
  });
});
