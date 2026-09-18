import { describe, expect, test } from "bun:test";
import { renderCommentBody, postOrUpdateReviewComment, type GhRunner } from "../src/github-comment.js";
import type { ReviewReport } from "../src/review-schema.js";

const report: ReviewReport = {
  summary: "one issue found",
  findings: [
    {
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
    },
    {
      severity: "non-critical",
      comment: "NaN not handled",
      test: {
        status: "suggested",
        testName: "formatCurrency handles NaN",
        testCode: "test(...)",
      },
    },
  ],
};

describe("renderCommentBody", () => {
  test("includes the PR-scoped marker", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]));
    expect(body).toContain("<!-- vette-review:pr-42 -->");
  });

  test("includes suggested test name and code for each finding", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]));
    expect(body).toContain("rejects negative quantity");
    expect(body).toContain("formatCurrency handles NaN");
    expect(body).toContain("```ts");
  });

  test("labels executed vs suggested status distinctly", () => {
    const body = renderCommentBody(42, report, new Set(["critical", "non-critical"]));
    expect(body).toContain("executed via `npm test`");
    expect(body).toContain("suggested (not executed)");
  });

  test("filters findings by postSeverities", () => {
    const body = renderCommentBody(42, report, new Set(["critical"]));
    expect(body).toContain("negative quantity");
    expect(body).not.toContain("formatCurrency handles NaN");
  });

  test("reports a clean summary when there are no findings", () => {
    const body = renderCommentBody(42, { findings: [] }, new Set(["critical", "non-critical"]));
    expect(body).toContain("No issues found");
  });
});

describe("postOrUpdateReviewComment", () => {
  test("creates a new comment when none exists", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const gh: GhRunner = async (args, opts) => {
      calls.push({ args, input: opts?.input });
      if (args[0] === "api") return { stdout: "", stderr: "" };
      return { stdout: "", stderr: "" };
    };

    const result = await postOrUpdateReviewComment({
      owner: "acme",
      repo: "widgets",
      prNumber: 7,
      report,
      postSeverities: new Set(["critical", "non-critical"]),
      gh,
    });

    expect(result.action).toBe("created");
    const createCall = calls.find((c) => c.args[0] === "pr" && c.args[1] === "comment");
    expect(createCall).toBeTruthy();
    expect(createCall?.args).toEqual(["pr", "comment", "7", "--repo", "acme/widgets", "--body-file", "-"]);
    expect(createCall?.input).toContain("vette-review:pr-7");
  });

  test("updates the existing marked comment instead of creating a duplicate", async () => {
    const calls: { args: string[]; input?: string }[] = [];
    const gh: GhRunner = async (args, opts) => {
      calls.push({ args, input: opts?.input });
      if (args[0] === "api" && args[1] === `repos/acme/widgets/issues/7/comments`) {
        return {
          stdout: JSON.stringify({ id: 999, body: "<!-- vette-review:pr-7 -->\nold body" }) + "\n",
          stderr: "",
        };
      }
      return { stdout: "", stderr: "" };
    };

    const result = await postOrUpdateReviewComment({
      owner: "acme",
      repo: "widgets",
      prNumber: 7,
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
