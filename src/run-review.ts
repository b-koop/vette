import { spawnSync } from "child_process";
import type { Config } from "./config.js";
import { parseAndValidateReviewReport, type ReviewReport } from "./review-schema.js";
import { REVIEW_DIRECTIVE_TEMPLATE } from "./pi-extension.js";

export type ReviewInput = {
  repository: string; // "owner/repo"
  pullRequestNumber?: number;
  baseSha: string;
  headSha: string;
};

export type ReviewRunResult =
  | { status: "empty-diff" }
  | { status: "malformed-output"; stderr: string; piExitStatus: number; spawnError: string | undefined; stdoutPreview: string }
  | { status: "success"; report: ReviewReport; exitCode: number };

export function listChangedFilesFromGit(baseSha: string, headSha: string): string[] {
  const res = spawnSync("git", ["diff", "--name-only", `${baseSha}..${headSha}`], { encoding: "utf8" });
  if (res.status !== 0) return [];
  const out = (res.stdout ?? "").toString().trim();
  if (!out) return [];
  return out.split("\n").map((s) => s.trim()).filter(Boolean);
}

export function computeDiff(baseSha: string, headSha: string): string {
  const res = spawnSync("git", ["diff", `${baseSha}..${headSha}`], {
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  if (res.status !== 0) return "";
  return (res.stdout ?? "").toString();
}

/**
 * Invokes the pi CLI in headless print mode against the diff, using the
 * bundled extension entry point to enforce JSON-only output and gate tool
 * access. Returns the raw stdout text for the caller to parse/validate.
 */
type InvokePiResult = { stdout: string; stderr: string; status: number; spawnError: string | undefined };

export function invokePi(
  diff: string,
  config: Config,
  extensionPath: string,
  envOverride: NodeJS.ProcessEnv = {},
): InvokePiResult {
  const args = [
    "-p",
    "Perform a code review on the following git diff. Return ONLY JSON matching the required schema.",
    "-e",
    extensionPath,
    "--tools",
    "read,grep,find,bash",
    "--no-session",
    "--approve",
    "--no-context-files",
    "--model",
    config.model,
  ];
  if (config.provider) {
    args.push("--provider", config.provider);
  }
  if (config.thinking) {
    args.push("--thinking", config.thinking);
  }

  const res = spawnSync(
    "pi",
    args,
    {
      input: diff,
      encoding: "utf8",
      maxBuffer: 50 * 1024 * 1024,
      env: {
        ...process.env,
        ...envOverride,
        PI_TELEMETRY: "0",
        PI_OFFLINE: "1",
        // Forwarded via env, never argv: argv is visible to any other
        // process on the runner via `ps`/`/proc/<pid>/cmdline`.
        ...(config.apiKey ? { PI_API_KEY: config.apiKey } : {}),
      },
    },
  );

  return {
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    status: res.status ?? 1,
    spawnError: res.error ? `${res.error.name}: ${res.error.message}` : undefined,
  };
}

export async function runReviewOnce(
  input: ReviewInput,
  config: Config,
  extensionPath: string,
): Promise<ReviewRunResult> {
  const changedFiles = listChangedFilesFromGit(input.baseSha, input.headSha);
  if (changedFiles.length === 0) {
    return { status: "empty-diff" };
  }

  const diff = computeDiff(input.baseSha, input.headSha);
  const { stdout, stderr, status: piExitStatus, spawnError } = invokePi(diff, config, extensionPath);

  try {
    const report = parseAndValidateReviewReport(stdout);
    const exitCode = report.findings.some((f) => f.severity === "critical") ? 4 : 0;
    return { status: "success", report, exitCode };
  } catch {
    return { status: "malformed-output", stderr, piExitStatus, spawnError, stdoutPreview: stdout.slice(0, 8000) };
  }
}

// exported for documentation/testing of the prompt contract
export const _directiveTemplate = REVIEW_DIRECTIVE_TEMPLATE;
