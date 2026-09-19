#!/usr/bin/env node
import fs from "fs";
import path from "path";

import {
  ALLOWED_SEVERITIES,
  DEFAULT_CONFIG,
  listChangedFilesFromGit,
  loadTrustedConfig,
  runReviewOnce,
  type BuiltInLaneConfig,
  type ReviewInput,
} from "./action-runtime-internals.js";

function getArgValue(flag: string): string | undefined {
  const idx = process.argv.findIndex((a) => a === flag);
  if (idx === -1) return undefined;
  const v = process.argv[idx + 1];
  if (!v) return undefined;
  return v;
}

function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

function printUsage(exitCode: number): never {
  // eslint-disable-next-line no-console
  console.error(
    [
      "Usage:",
      "  vette --repository <owner/repo> --baseSha <sha> --headSha <sha> [--changedFiles <comma,separated>]",
      "  vette --repository <owner/repo> --baseSha <sha> --headSha <sha> [--changedFilesFile <path>]",
      "Options:",
      "  --trustedConfig <path>   (optional, JSON)",
      "  --changedFiles <list>    (optional) comma-separated paths",
      "  --changedFilesFile <p>   (optional) file containing newline-delimited paths",
      "  --failOn <blocker|concern|suggestion> (optional override)",
      "  --workDir <dir>          (optional) defaults to process.cwd()",
      "  --help",
    ].join("\n"),
  );
  process.exit(exitCode);
}

async function main(): Promise<void> {
  if (hasFlag("--help") || hasFlag("-h")) {
    printUsage(0);
  }

  const repository = getArgValue("--repository");
  const baseSha = getArgValue("--baseSha");
  const headSha = getArgValue("--headSha");

  if (!repository || !baseSha || !headSha) {
    printUsage(2);
  }

  const trustedConfigPath = getArgValue("--trustedConfig");
  const workDir = getArgValue("--workDir") ?? process.cwd();

  const changedFilesArg = getArgValue("--changedFiles");
  const changedFilesFile = getArgValue("--changedFilesFile");

  let changedFiles: string[] = [];
  if (changedFilesArg) {
    changedFiles = changedFilesArg
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (changedFilesFile) {
    const raw = fs.readFileSync(changedFilesFile, "utf8");
    changedFiles = raw
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    // Best-effort: matches the action behavior.
    changedFiles = listChangedFilesFromGit(baseSha, headSha);
  }

  const pulledTrusted = loadTrustedConfig(trustedConfigPath);
  let config: BuiltInLaneConfig = pulledTrusted.config;

  const failOnOverride = getArgValue("--failOn");
  if (failOnOverride) {
    const normalized = failOnOverride.trim();
    if (ALLOWED_SEVERITIES.includes(normalized as BuiltInLaneConfig["failOn"])) {
      config = { ...config, failOn: normalized as BuiltInLaneConfig["failOn"] };
    }
  }

  const input: ReviewInput = {
    repository,
    pullRequestNumber: undefined,
    baseSha,
    headSha,
    changedFiles,
  };

  const report = await runReviewOnce(input, config ?? DEFAULT_CONFIG);

  // eslint-disable-next-line no-console
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err: unknown) => {
  // eslint-disable-next-line no-console
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
