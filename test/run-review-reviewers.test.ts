import { describe, expect, test } from "bun:test";
import { execSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  splitDiffByFile,
  extractDiffForFiles,
  buildReviewerExtraDirective,
  runReviewOnce,
} from "../src/run-review.js";
import type { ReviewerDefinition } from "../src/reviewer-schema.js";
import { loadConfig } from "../src/config.js";

const SAMPLE_DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 111..222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1 +1 @@",
  "-console.log(1)",
  "+console.log(2)",
  "diff --git a/docs/guide.prompt.md b/docs/guide.prompt.md",
  "index 333..444 100644",
  "--- a/docs/guide.prompt.md",
  "+++ b/docs/guide.prompt.md",
  "@@ -1 +1 @@",
  "-Always do X.",
  "+Always do X unless Y.",
  "",
].join("\n");

describe("splitDiffByFile / extractDiffForFiles", () => {
  test("splits a multi-file unified diff keyed by the post-change path", () => {
    const byFile = splitDiffByFile(SAMPLE_DIFF);
    expect([...byFile.keys()]).toEqual(["src/a.ts", "docs/guide.prompt.md"]);
    expect(byFile.get("src/a.ts")).toContain("console.log(2)");
  });

  test("extracts only the requested files' sections, in the requested order", () => {
    const scoped = extractDiffForFiles(SAMPLE_DIFF, ["docs/guide.prompt.md"]);
    expect(scoped).toContain("Always do X unless Y.");
    expect(scoped).not.toContain("console.log(2)");
  });

  test("silently drops a requested file with no matching diff section", () => {
    expect(extractDiffForFiles(SAMPLE_DIFF, ["nonexistent.txt"])).toBe("");
  });
});

describe("buildReviewerExtraDirective", () => {
  const reviewer: ReviewerDefinition = {
    name: "prompt-clarity",
    description: "Reviews prompt files for clarity.",
    when: { glob: ["**/*.prompt.md"] },
    body: "Look for absolute statements.",
    sourcePath: "reviewers/prompt-clarity.md",
  };

  test("names the lane, scopes it to the matched files, and includes the reviewer body", () => {
    const directive = buildReviewerExtraDirective(reviewer, ["docs/guide.prompt.md"]);
    expect(directive).toContain('"prompt-clarity"');
    expect(directive).toContain("docs/guide.prompt.md");
    expect(directive).toContain("Look for absolute statements.");
  });
});

function initGitRepo(): { dir: string; base: string; head: string } {
  const dir = mkdtempSync(join(tmpdir(), "vette-repo-"));
  const run = (cmd: string) => execSync(cmd, { cwd: dir, stdio: "pipe" });
  run("git init -q");
  run("git config user.email test@example.com");
  run("git config user.name test");

  writeFileSync(join(dir, "src.ts"), "console.log(1);\n");
  run("git add -A");
  run("git commit -q -m base");
  const base = execSync("git rev-parse HEAD", { cwd: dir }).toString().trim();

  writeFileSync(join(dir, "src.ts"), "console.log(2);\n");
  writeFileSync(join(dir, "guide.prompt.md"), "You must always do X.\n");
  run("git add -A");
  run("git commit -q -m head");
  const head = execSync("git rev-parse HEAD", { cwd: dir }).toString().trim();

  return { dir, base, head };
}

/** A fake `pi` that logs each invocation (env flag + call order) and returns a distinguishable report. */
function installFakePi(binDir: string, logPath: string): void {
  writeFileSync(
    join(binDir, "pi"),
    [
      "#!/bin/sh",
      "cat > /dev/null",
      'FLAG="no-extra"',
      'if [ -n "$VETTE_REVIEWER_EXTRA_DIRECTIVE" ]; then FLAG="has-extra"; fi',
      `echo "$FLAG" >> ${JSON.stringify(logPath)}`,
      `printf '{"findings":[{"severity":"non-critical","comment":"from-%s","test":{"status":"suggested","testName":"t","testCode":"c"}}]}' "$FLAG"`,
    ].join("\n") + "\n",
  );
  chmodSync(join(binDir, "pi"), 0o755);
}

describe("runReviewOnce reviewer lanes", () => {
  test("with no reviewers directory, behaves exactly like a single default-only run", async () => {
    const { dir, base, head } = initGitRepo();
    const binDir = mkdtempSync(join(tmpdir(), "vette-bin-"));
    const logPath = join(binDir, "calls.log");
    installFakePi(binDir, logPath);

    const originalCwd = process.cwd();
    const originalPath = process.env.PATH;
    process.chdir(dir);
    process.env.PATH = `${binDir}:${originalPath}`;
    try {
      const config = loadConfig({ VETTE_TEST_COMMAND: "true" } as NodeJS.ProcessEnv);
      const result = await runReviewOnce(
        { repository: "o/r", baseSha: base, headSha: head },
        config,
        "extension.js",
        join(dir, "reviewers-does-not-exist"),
      );
      expect(result.status).toBe("success");
      if (result.status === "success") {
        expect(result.report.findings).toHaveLength(1);
      }
      expect(readFileSync(logPath, "utf8").trim().split("\n")).toEqual(["no-extra"]);
    } finally {
      process.chdir(originalCwd);
      process.env.PATH = originalPath;
    }
  });

  test("runs a matched reviewer lane as a second, scoped invocation and merges its findings", async () => {
    const { dir, base, head } = initGitRepo();
    const binDir = mkdtempSync(join(tmpdir(), "vette-bin-"));
    const logPath = join(binDir, "calls.log");
    installFakePi(binDir, logPath);

    const reviewersDir = join(dir, "reviewers");
    mkdirSync(reviewersDir);
    writeFileSync(
      join(reviewersDir, "prompt-clarity.md"),
      ["---", "name: prompt-clarity", "description: d", "when:", "  glob:", '    - "**/*.prompt.md"', "---", "", "body"].join(
        "\n",
      ),
    );

    const originalCwd = process.cwd();
    const originalPath = process.env.PATH;
    process.chdir(dir);
    process.env.PATH = `${binDir}:${originalPath}`;
    try {
      const config = loadConfig({ VETTE_TEST_COMMAND: "true" } as NodeJS.ProcessEnv);
      const result = await runReviewOnce({ repository: "o/r", baseSha: base, headSha: head }, config, "extension.js", reviewersDir);

      expect(result.status).toBe("success");
      if (result.status === "success") {
        expect(result.report.findings).toHaveLength(2);
      }
      // First call is the default whole-diff pass (no extra directive env var);
      // second call is the prompt-clarity lane (env var set).
      expect(readFileSync(logPath, "utf8").trim().split("\n")).toEqual(["no-extra", "has-extra"]);
    } finally {
      process.chdir(originalCwd);
      process.env.PATH = originalPath;
    }
  });

  test("skips invoking a reviewer whose glob matches none of the changed files", async () => {
    const { dir, base, head } = initGitRepo();
    const binDir = mkdtempSync(join(tmpdir(), "vette-bin-"));
    const logPath = join(binDir, "calls.log");
    installFakePi(binDir, logPath);

    const reviewersDir = join(dir, "reviewers");
    mkdirSync(reviewersDir);
    writeFileSync(
      join(reviewersDir, "java-only.md"),
      ["---", "name: java-only", "description: d", "when:", "  glob:", '    - "**/*.java"', "---", "", "body"].join("\n"),
    );

    const originalCwd = process.cwd();
    const originalPath = process.env.PATH;
    process.chdir(dir);
    process.env.PATH = `${binDir}:${originalPath}`;
    try {
      const config = loadConfig({ VETTE_TEST_COMMAND: "true" } as NodeJS.ProcessEnv);
      const result = await runReviewOnce({ repository: "o/r", baseSha: base, headSha: head }, config, "extension.js", reviewersDir);

      expect(result.status).toBe("success");
      expect(readFileSync(logPath, "utf8").trim().split("\n")).toEqual(["no-extra"]);
    } finally {
      process.chdir(originalCwd);
      process.env.PATH = originalPath;
    }
  });
});
