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
