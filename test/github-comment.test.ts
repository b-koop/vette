import { describe, expect, test } from "bun:test";
import { renderCommentBody, postOrUpdateReviewComment, type GhRunner } from "../src/github-comment.js";
import type { Finding, ReviewReport } from "../src/review-schema.js";

const criticalFinding: Finding = {
  severity: "critical",
  title: "Negative quantities should be rejected, but discount accepts them.",
  comment: "negative quantity is not rejected",
  discovery: "Found by tracing the changed discount calculation.",
  file: "src/billing/discount.ts",
  line: 47,
  test: {
    status: "executed",
    testName: "rejects negative quantity",
    testCode: "test(...)",
    command: "vette-test-adapter",
    outcome: "failed",
    outputExcerpt: "FAIL discount.test.ts",
  },
};

const generalFinding: Finding = {
  severity: "non-critical",
  title: "NaN should have a fallback, but formatCurrency returns NaN.",
  comment: "NaN not handled",
  discovery: "Found by examining formatter inputs.",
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
  test("renders the expectation before discovery and test folds", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]), [generalFinding], 1);
    const titleIndex = body.indexOf(generalFinding.title);
    const discoveryIndex = body.indexOf("<summary>How this was found</summary>");
    const testIndex = body.indexOf("<summary>Reproducing test: formatCurrency handles NaN</summary>");
    expect(titleIndex).toBeGreaterThanOrEqual(0);
    expect(titleIndex).toBeLessThan(discoveryIndex);
    expect(discoveryIndex).toBeLessThan(testIndex);
    expect(body).toContain(generalFinding.discovery);
    expect(body).toContain(generalFinding.test.testCode);
  });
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

    if (args[0] === "api" && args.includes("PATCH")) {
      return { stdout: "", stderr: "" };
    }
    if (args[0] === "api" && args.includes("DELETE")) {
      handlers.onDelete?.(args);
      return { stdout: "", stderr: "" };
    }
    if (args[0] === "api" && args[1]?.includes("/issues/") && args[1]?.includes("/comments")) {
      return handlers.onListIssueComments?.() ?? { stdout: "", stderr: "" };
    }
    if (args[0] === "api" && args[1]?.includes("/pulls/") && args[1]?.endsWith("/comments") && !args.some((a) => a.startsWith("line="))) {
      return handlers.onListReviewComments?.() ?? { stdout: "", stderr: "" };
    }
    if (args[0] === "api" && args.some((a) => a.startsWith("line="))) {
      const result = handlers.onInlinePost?.(args, opts?.input) ?? { stdout: "", stderr: "" };
      if (result instanceof Error) throw result;
      return result;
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

    const inlineCall = calls.find((c) => c.args.some((a) => a.startsWith("line=")));
    expect(inlineCall?.args).toContain("path=src/billing/discount.ts");
    expect(inlineCall?.args).toContain("line=47");
    expect(inlineCall?.args).not.toContain("start_line=47");
    expect(inlineCall?.args).not.toContain("start_side=RIGHT");
    expect(inlineCall?.args).toContain("commit_id=deadbeef");
    expect(inlineCall?.input).toContain("negative quantity");
    expect(inlineCall?.input).toContain("test(...)");
    expect(inlineCall?.input).toContain("Isolated test adapter: failed via `vette-test-adapter`");

    // body must be posted via -F (typed field, supports @- stdin), not -f
    // (raw literal field, which would post the literal string "@-").
    const bodyFlagIndex = inlineCall!.args.indexOf("body=@-");
    expect(inlineCall!.args[bodyFlagIndex - 1]).toBe("-F");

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
    expect(summaryCall?.input).toContain("<summary>How this was found</summary>");
    expect(summaryCall?.input).toContain("<summary>Reproducing test: rejects negative quantity</summary>");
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

    // body must be posted via -F (typed field), not -f, or gh posts the
    // literal string "@-" instead of reading the rendered body from stdin.
    const bodyFlagIndex = patchCall!.args.indexOf("body=@-");
    expect(patchCall!.args[bodyFlagIndex - 1]).toBe("-F");
  });

  test("does not post inline comments for severities excluded from postSeverities", async () => {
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
      report, // criticalFinding has file/line; generalFinding does not
      postSeverities: new Set(["non-critical"]),
      gh,
    });

    // criticalFinding is excluded by postSeverities, so no inline post happens
    // even though it has a file/line.
    expect(result.inlinePosted).toBe(0);
    const inlineCall = calls.find((c) => c.args.some((a) => a.startsWith("line=")));
    expect(inlineCall).toBeUndefined();
  });

  test("propagates a non-placement gh failure instead of treating it as a rejected line", async () => {
    const gh: GhRunner = async (args) => {
      if (args[0] === "api" && args.some((a) => a.startsWith("line="))) {
        const err = new Error("gh api ... exited 1: HTTP 401 Bad credentials") as Error & { stderr?: string };
        err.stderr = "HTTP 401 Bad credentials";
        throw err;
      }
      return { stdout: "", stderr: "" };
    };

    await expect(
      postOrUpdateReviewComment({
        owner: "acme",
        repo: "widgets",
        prNumber: 7,
        headSha: "deadbeef",
        report,
        postSeverities: new Set(["critical", "non-critical"]),
        gh,
      }),
    ).rejects.toThrow(/401/);
  });

  test("still falls back to the summary on a genuine 422 placement rejection", async () => {
    const gh: GhRunner = async (args) => {
      if (args[0] === "api" && args.some((a) => a.startsWith("line="))) {
        throw new Error("gh api ... exited 1: HTTP 422 Unprocessable Entity: line must be part of the diff");
      }
      return { stdout: "", stderr: "" };
    };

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
  });
  test("posts multiline locations using both range endpoints and their sides", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const ranged: Finding = {
      ...criticalFinding,
      startLine: 44,
      startSide: "LEFT",
      side: "RIGHT",
    };
    const gh = makeGh({
      calls,
      onListIssueComments: () => ({ stdout: "", stderr: "" }),
      onListReviewComments: () => ({ stdout: "", stderr: "" }),
      onInlinePost: () => ({ stdout: "{}", stderr: "" }),
    });
    await postOrUpdateReviewComment({
      owner: "acme", repo: "widgets", prNumber: 7, headSha: "deadbeef",
      report: { findings: [ranged] }, postSeverities: new Set(["critical"]), gh,
    });
    const args = calls.find((call) => call.args.some((arg) => arg.startsWith("line=")))?.args ?? [];
    expect(args).toContain("start_line=44");
    expect(args).toContain("start_side=LEFT");
    expect(args).toContain("line=47");
    expect(args).toContain("side=RIGHT");
  });
});
