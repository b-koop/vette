import { spawnSync } from "child_process";
import type { Config } from "./config.js";
import { parseAndValidateReviewReport, type ReviewReport } from "./review-schema.js";
import { REVIEW_DIRECTIVE_TEMPLATE } from "./pi-extension.js";
import { loadReviewers, DEFAULT_REVIEWERS_DIR } from "./reviewer-loader.js";
import { reviewerMatchesFile, type DiffStatus, type FileContext } from "./file-matcher.js";
import type { ReviewerDefinition } from "./reviewer-schema.js";

export type ReviewInput = {
  repository: string; // "owner/repo"
  pullRequestNumber?: number;
  baseSha: string;
  headSha: string;
};

export type ReviewRunResult =
  | { status: "empty-diff" }
  | {
      status: "malformed-output";
      stderr: string;
      piExitStatus: number;
      spawnError: string | undefined;
      stdoutPreview: string;
      // Set when the malformed output came from a reviewer lane pass
      // rather than the default whole-diff review, for diagnosability.
      reviewer?: string;
    }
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

export type ChangedFileStatus = { path: string; status: DiffStatus };

export function listChangedFilesWithStatus(baseSha: string, headSha: string): ChangedFileStatus[] {
  const res = spawnSync("git", ["diff", "--name-status", `${baseSha}..${headSha}`], { encoding: "utf8" });
  if (res.status !== 0) return [];
  const out = (res.stdout ?? "").toString().trim();
  if (!out) return [];
  return out
    .split("\n")
    .map((line) => {
      const parts = line.split("\t");
      const rawStatus = parts[0] ?? "";
      // Rename/copy lines look like "R100\told/path\tnew/path"; the last
      // tab-separated field is always the file's current (new) path.
      const path = parts[parts.length - 1]?.trim();
      const status: DiffStatus = rawStatus.startsWith("A")
        ? "added"
        : rawStatus.startsWith("D")
          ? "deleted"
          : rawStatus.startsWith("R") || rawStatus.startsWith("C")
            ? "renamed"
            : "modified";
      return path ? { path, status } : null;
    })
    .filter((f): f is ChangedFileStatus => f !== null);
}

/**
 * Splits a unified `git diff` into per-file sections keyed by the file's
 * current (post-change) path, so a reviewer lane can be given only the
 * diff text for the files it actually matched instead of the whole PR.
 */
export function splitDiffByFile(diff: string): Map<string, string> {
  const sections = diff.split(/(?=^diff --git )/m).filter(Boolean);
  const byFile = new Map<string, string>();
  for (const section of sections) {
    const header = section.match(/^diff --git a\/(.+?) b\/(.+?)$/m);
    if (!header || header[2] === undefined) continue;
    byFile.set(header[2], section);
  }
  return byFile;
}

export function extractDiffForFiles(diff: string, files: string[]): string {
  const byFile = splitDiffByFile(diff);
  return files
    .map((f) => byFile.get(f))
    .filter((s): s is string => Boolean(s))
    .join("\n");
}

function buildFileContexts(diff: string, statuses: ChangedFileStatus[]): FileContext[] {
  const byFile = splitDiffByFile(diff);
  return statuses.map((s) => ({ path: s.path, status: s.status, diffText: byFile.get(s.path) ?? "" }));
}

/**
 * Instructs a reviewer-lane pass to focus only on its own concern and only
 * on the files it matched, without redefining the JSON-output contract
 * (that stays in REVIEW_DIRECTIVE_TEMPLATE, shared with the default pass).
 */
export function buildReviewerExtraDirective(reviewer: ReviewerDefinition, matchedFiles: string[]): string {
  return [
    `You are running an additional, focused review lane: "${reviewer.name}".`,
    reviewer.description,
    "",
    `Focus ONLY on this lane's concern below, and ONLY on these changed files: ${matchedFiles.join(", ")}.`,
    "Do not report findings about unrelated files or unrelated concerns already covered by the general review.",
    "",
    reviewer.body,
  ].join("\n");
}

/**
 * pi does not read a generic `PI_API_KEY`; it resolves credentials per
 * provider (CLI --api-key flag > auth.json > this provider-specific env
 * var > models.json), keyed by the same provider slug pi's own --provider
 * flag and model "provider/id" prefix use. See pi's docs/providers.md
 * "API Keys" table (env var column) for the full list this mirrors.
 */
const PROVIDER_API_KEY_ENV_VARS: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  "ant-ling": "ANT_LING_API_KEY",
  "azure-openai-responses": "AZURE_OPENAI_API_KEY",
  openai: "OPENAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  nvidia: "NVIDIA_API_KEY",
  google: "GEMINI_API_KEY",
  mistral: "MISTRAL_API_KEY",
  groq: "GROQ_API_KEY",
  cerebras: "CEREBRAS_API_KEY",
  xai: "XAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  zai: "ZAI_API_KEY",
  opencode: "OPENCODE_API_KEY",
  "opencode-go": "OPENCODE_API_KEY",
  radius: "RADIUS_API_KEY",
  huggingface: "HF_TOKEN",
  fireworks: "FIREWORKS_API_KEY",
  together: "TOGETHER_API_KEY",
  baseten: "BASETEN_API_KEY",
};

/**
 * Resolves the env var pi reads the configured api key from, given the
 * effective provider slug (config.provider, or the "provider/id" prefix of
 * config.model when provider is unset). Returns undefined for a provider
 * pi doesn't have a known env var for (e.g. a custom provider declared in
 * models.json), in which case the caller must fall back to pi's --api-key
 * flag to keep the key working at all.
 */
export function resolveApiKeyEnvVar(config: Config): string | undefined {
  const provider = config.provider ?? config.model.split("/")[0];
  return provider ? PROVIDER_API_KEY_ENV_VARS[provider] : undefined;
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

  // Prefer forwarding the key via the provider's own env var, which pi
  // resolves without ever putting it in argv (visible via
  // `ps`/`/proc/<pid>/cmdline`). Only fall back to the --api-key flag for
  // a provider we don't have a known env var mapping for, so an unmapped
  // (e.g. custom) provider doesn't silently lose the configured key.
  const apiKeyEnvVar = config.apiKey ? resolveApiKeyEnvVar(config) : undefined;
  if (config.apiKey && !apiKeyEnvVar) {
    args.push("--api-key", config.apiKey);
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
        ...(apiKeyEnvVar ? { [apiKeyEnvVar]: config.apiKey } : {}),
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
  reviewersDir: string = DEFAULT_REVIEWERS_DIR,
): Promise<ReviewRunResult> {
  const changedFiles = listChangedFilesFromGit(input.baseSha, input.headSha);
  if (changedFiles.length === 0) {
    return { status: "empty-diff" };
  }

  const diff = computeDiff(input.baseSha, input.headSha);
  const { stdout, stderr, status: piExitStatus, spawnError } = invokePi(diff, config, extensionPath);

  let report: ReviewReport;
  try {
    report = parseAndValidateReviewReport(stdout);
  } catch {
    return { status: "malformed-output", stderr, piExitStatus, spawnError, stdoutPreview: stdout.slice(0, 8000) };
  }

  // Additional, optionally-defined reviewer lanes (see reviewer-loader.ts):
  // purely additive on top of the default whole-diff review above, so a
  // repo with no `reviewers/` directory behaves exactly as before. Each
  // matched reviewer gets its own scoped pi invocation, run in file order
  // rather than merged into one prompt, so findings stay attributable to a
  // specific lane and lanes don't compete for the same context window.
  const reviewers = loadReviewers(reviewersDir);
  if (reviewers.length > 0) {
    const statuses = listChangedFilesWithStatus(input.baseSha, input.headSha);
    const fileContexts = buildFileContexts(diff, statuses);

    for (const reviewer of reviewers) {
      const matchedFiles = fileContexts.filter((f) => reviewerMatchesFile(reviewer.when, f)).map((f) => f.path);
      if (matchedFiles.length === 0) continue;

      const scopedDiff = extractDiffForFiles(diff, matchedFiles);
      const extraDirective = buildReviewerExtraDirective(reviewer, matchedFiles);
      const laneResult = invokePi(scopedDiff, config, extensionPath, {
        VETTE_REVIEWER_EXTRA_DIRECTIVE: extraDirective,
      });

      try {
        const laneReport = parseAndValidateReviewReport(laneResult.stdout);
        report = { summary: report.summary, findings: [...report.findings, ...laneReport.findings] };
      } catch {
        // Fail-closed, matching the default pass above: a reviewer lane is
        // part of the review contract, so its malformed output is a hard
        // error for the whole run rather than a silently dropped lane.
        return {
          status: "malformed-output",
          stderr: laneResult.stderr,
          piExitStatus: laneResult.status,
          spawnError: laneResult.spawnError,
          stdoutPreview: laneResult.stdout.slice(0, 8000),
          reviewer: reviewer.name,
        };
      }
    }
  }

  const exitCode = report.findings.some((f) => f.severity === "critical") ? 4 : 0;
  return { status: "success", report, exitCode };
}

// exported for documentation/testing of the prompt contract
export const _directiveTemplate = REVIEW_DIRECTIVE_TEMPLATE;
