#!/usr/bin/env node
import path from "path";
import { fileURLToPath } from "url";
import { loadConfig, ConfigError, isValidThinkingLevel, ALLOWED_THINKING_LEVELS } from "./config.js";
import { runReviewOnce } from "./run-review.js";
import { postOrUpdateReviewComment } from "./github-comment.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.findIndex((a) => a === flag);
  if (idx === -1) return undefined;
  return process.argv[idx + 1];
}

function printUsage(exitCode: number): never {
  console.error(
    [
      "Usage:",
      "  vette-review --repository <owner/repo> --baseSha <sha> --headSha <sha> [--pr <number>] [--thinking <level>]",
      "Options:",
      "  --pr <number>       Pull request number; when provided and a GitHub token is configured, posts/updates a PR comment.",
      `  --thinking <level>  Reasoning effort passed to pi (${ALLOWED_THINKING_LEVELS.join(", ")}). Default: medium.`,
      "  --help",
    ].join("\n"),
  );
  process.exit(exitCode);
}

async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    printUsage(0);
  }

  const repository = getArgValue("--repository");
  const baseSha = getArgValue("--baseSha");
  const headSha = getArgValue("--headSha");
  const prArg = getArgValue("--pr");
  const thinkingArg = getArgValue("--thinking");

  if (!repository || !baseSha || !headSha) {
    printUsage(2);
  }

  if (thinkingArg !== undefined && !isValidThinkingLevel(thinkingArg)) {
    console.error(
      `Configuration error: invalid --thinking level "${thinkingArg}" (must be one of ${ALLOWED_THINKING_LEVELS.join(", ")})`,
    );
    process.exit(2);
  }

  let config;
  try {
    config = loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`Configuration error: ${err.message}`);
      process.exit(2);
    }
    throw err;
  }

  if (thinkingArg !== undefined && isValidThinkingLevel(thinkingArg)) {
    config.thinking = thinkingArg;
  }

  const extensionPath = path.join(__dirname, "pi-extension-entry.js");
  const result = await runReviewOnce(
    { repository, baseSha, headSha, pullRequestNumber: prArg ? Number(prArg) : undefined },
    config,
    extensionPath,
  );

  if (result.status === "empty-diff") {
    console.log(JSON.stringify({ status: "empty-diff", findings: [] }, null, 2));
    process.exit(0);
  }

  if (result.status === "malformed-output") {
    console.error(`Review agent produced malformed output (pi exit status: ${result.piExitStatus}):`);
    if (result.spawnError) {
      console.error(`Failed to launch pi: ${result.spawnError}`);
    }
    if (result.stderr) {
      console.error("--- pi stderr ---");
      console.error(result.stderr);
    }
    if (result.stdoutPreview) {
      console.error("--- pi stdout (first 8000 chars) ---");
      console.error(result.stdoutPreview);
    }
    if (!result.spawnError && !result.stderr && !result.stdoutPreview) {
      console.error("pi produced no output on stdout or stderr and no spawn error was captured.");
    }
    process.exit(3);
  }

  console.log(JSON.stringify(result.report, null, 2));

  if (prArg && config.githubToken && config.failOn !== undefined) {
    const [owner, repo] = repository.split("/");
    if (owner && repo) {
      const { action, inlinePosted, summaryOnly } = await postOrUpdateReviewComment({
        owner,
        repo,
        prNumber: Number(prArg),
        headSha,
        report: result.report,
        postSeverities: config.postSeverities,
      });
      console.error(`PR comment ${action}. ${inlinePosted} finding(s) posted inline, ${summaryOnly} in the summary.`);
    }
  }

  if (config.failOn === "critical" && result.exitCode === 4) {
    process.exit(4);
  }
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
