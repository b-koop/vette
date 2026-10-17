#!/usr/bin/env node
import path from "path";
import { fileURLToPath } from "url";
import {
  loadConfig,
  ConfigError,
  isValidThinkingLevel,
  isValidFailOn,
  parsePostSeverities,
  ALLOWED_THINKING_LEVELS,
  ALLOWED_FAIL_ON,
} from "./config.js";
import { runReviewOnce } from "./run-review.js";
import { withDurableReview } from "./durable-review-store.js";
import { postOrUpdateReviewComment } from "./github-comment.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Returns the value following `flag` in argv, or undefined if `flag` isn't
 * present at all. Exits with usage error 2 if `flag` IS present but its
 * value is missing or itself looks like a flag (e.g. `--model --fail-on
 * none` would otherwise silently set model to the literal "--fail-on" and
 * drop both intended settings) or empty (e.g. `--model ""`).
 */
function getArgValue(flag: string): string | undefined {
  const idx = process.argv.findIndex((a) => a === flag);
  if (idx === -1) return undefined;
  const value = process.argv[idx + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    console.error(`Configuration error: ${flag} requires a value`);
    printUsage(2);
  }
  return value;
}

function printUsage(exitCode: number): never {
  console.error(
    [
      "Usage:",
      "  vette-review --repository <owner/repo> --baseSha <sha> --headSha <sha> [options]",
      "",
      "Required:",
      "  --repository <owner/repo>",
      "  --baseSha <sha>",
      "  --headSha <sha>",
      "",
      "Options:",
      "  --pr <number>            Pull request number; when provided and a GitHub token is configured, posts/updates a PR comment.",
      "  --provider <name>        Provider passed to pi's --provider flag (e.g. anthropic, openrouter, openai). Default: unset (let model/pi decide).",
      "  --model <id>             Model passed to pi's --model flag. Default: anthropic/claude-sonnet-5.",
      `  --thinking <level>       Reasoning effort passed to pi (${ALLOWED_THINKING_LEVELS.join(", ")}). Default: unset (pi's own default; --thinking is only passed to pi when this is set).`,
      `  --fail-on <level>        Minimum severity that fails the job (${ALLOWED_FAIL_ON.join(", ")}). Default: critical.`,
      "  --post-severities <csv>  Comma-separated severities to render as full findings in the PR comment. Default: critical,non-critical.",
      "  --help",
      "",
      "API keys and tokens (ANTHROPIC_API_KEY/OPENROUTER_API_KEY/etc via pi, PI_API_KEY, GH_TOKEN/GITHUB_TOKEN) are read from",
      "the environment only, never accepted as arguments, so they never appear in process listings or CI-echoed commands.",
      "",
      "test-command is also environment-only (VETTE_TEST_COMMAND / INPUT_TEST_COMMAND) and is required as adapter input.",
      "Set VETTE_TEST_ADAPTER to a trusted executable name on PATH to execute generated tests in its isolated sandbox.",
      "Without an adapter, generated test code is posted as a suggestion and is not executed."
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
  const providerArg = getArgValue("--provider");
  const modelArg = getArgValue("--model");
  const thinkingArg = getArgValue("--thinking");
  const failOnArg = getArgValue("--fail-on");
  const postSeveritiesArg = getArgValue("--post-severities");

  if (!repository || !baseSha || !headSha) {
    printUsage(2);
  }

  if (thinkingArg !== undefined && !isValidThinkingLevel(thinkingArg)) {
    console.error(
      `Configuration error: invalid --thinking level "${thinkingArg}" (must be one of ${ALLOWED_THINKING_LEVELS.join(", ")})`,
    );
    process.exit(2);
  }

  if (failOnArg !== undefined && !isValidFailOn(failOnArg)) {
    console.error(
      `Configuration error: invalid --fail-on level "${failOnArg}" (must be one of ${ALLOWED_FAIL_ON.join(", ")})`,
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

  if (providerArg !== undefined) config.provider = providerArg;
  if (modelArg !== undefined) config.model = modelArg;
  if (thinkingArg !== undefined && isValidThinkingLevel(thinkingArg)) config.thinking = thinkingArg;
  if (failOnArg !== undefined && isValidFailOn(failOnArg)) config.failOn = failOnArg;
  if (postSeveritiesArg !== undefined) {
    try {
      config.postSeverities = parsePostSeverities(postSeveritiesArg);
    } catch (err) {
      if (err instanceof ConfigError) {
        console.error(`Configuration error: ${err.message}`);
        process.exit(2);
      }
      throw err;
    }
  }

  const extensionPath = path.join(__dirname, "pi-extension-entry.js");
  const reviewInput = { repository, baseSha, headSha, pullRequestNumber: prArg ? Number(prArg) : undefined };
  const runKey = `${repository}:${prArg ?? "cli"}:${baseSha}:${headSha}`;
  const [owner, repo] = repository.split("/");
  const publish = prArg && config.githubToken && owner && repo
    ? async (reviewResult: Awaited<ReturnType<typeof runReviewOnce>>) => {
        if (reviewResult.status !== "success") return;
        const { action, inlinePosted, summaryOnly } = await postOrUpdateReviewComment({
          owner,
          repo,
          prNumber: Number(prArg),
          headSha,
          report: reviewResult.report,
          postSeverities: config.postSeverities,
        });
        console.error(`PR comment ${action}. ${inlinePosted} finding(s) posted inline, ${summaryOnly} in the summary.`);
      }
    : undefined;
  const result = await withDurableReview(
    runKey,
    (journal) => runReviewOnce(reviewInput, config, extensionPath, undefined, journal),
    (report) => ({ status: "success" as const, report, exitCode: report.findings.some((finding) => finding.severity === "critical") ? 4 : 0 }),
    publish,
  );

  if (result.status === "empty-diff") {
    console.log(JSON.stringify({ status: "empty-diff", findings: [] }, null, 2));
    process.exit(0);
  }

  if (result.status === "malformed-output") {
    const laneNote = result.reviewer ? ` (reviewer lane: ${result.reviewer})` : "";
    console.error(`Review agent produced malformed output${laneNote} (pi exit status: ${result.piExitStatus}):`);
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

  if (config.failOn === "critical" && result.exitCode === 4) {
    process.exit(4);
  }
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
  process.exit(1);
});
