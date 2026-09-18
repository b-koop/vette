import { validateConfiguredTestCommand } from "./test-command-allowlist.js";

export type FailOn = "critical" | "none";
export type PostSeverity = "critical" | "non-critical";

export const ALLOWED_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof ALLOWED_THINKING_LEVELS)[number];

export const ALLOWED_FAIL_ON = ["critical", "none"] as const;
export const DEFAULT_MODEL = "anthropic/claude-sonnet-5";
export const DEFAULT_FAIL_ON: FailOn = "critical";
export const DEFAULT_POST_SEVERITIES: PostSeverity[] = ["critical", "non-critical"];

export type Config = {
  provider: string | undefined;
  model: string;
  apiKey: string | undefined;
  // Unset by default: pi is only invoked with --thinking when the caller
  // explicitly asks for a level (via --thinking or the `thinking` action
  // input), so an unconfigured run gets pi's own default behavior rather
  // than this tool silently forcing "medium" on every invocation.
  thinking: ThinkingLevel | undefined;
  testCommand: string | undefined;
  failOn: FailOn;
  postSeverities: Set<PostSeverity>;
  githubToken: string | undefined;
  maxTestCommandCalls: number;
};

export class ConfigError extends Error {}

function readEnvOrInput(env: NodeJS.ProcessEnv, name: string): string | undefined {
  // Mirrors GitHub Actions' convention of exposing `with:` inputs as
  // INPUT_<NAME> env vars, while also allowing a plain env var of the same
  // name for local/non-Action invocation.
  const inputKey = `INPUT_${name.replace(/-/g, "_").toUpperCase()}`;
  const envKey = name.replace(/-/g, "_").toUpperCase();
  const value = env[inputKey] ?? env[envKey];
  return value && value.trim().length > 0 ? value : undefined;
}

export function isValidThinkingLevel(value: string): value is ThinkingLevel {
  return (ALLOWED_THINKING_LEVELS as readonly string[]).includes(value);
}

export function isValidFailOn(value: string): value is FailOn {
  return (ALLOWED_FAIL_ON as readonly string[]).includes(value);
}

export function validateTestCommand(value: string): void {
  const check = validateConfiguredTestCommand(value);
  if (!check.allowed) {
    throw new ConfigError(`Invalid test-command configuration: ${check.reason}`);
  }
}

export function parsePostSeverities(raw: string): Set<PostSeverity> {
  const severities = new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is PostSeverity => s === "critical" || s === "non-critical"),
  );
  if (severities.size === 0) {
    throw new ConfigError(
      `Invalid post-severities configuration: "${raw}" (must be a comma-separated list of "critical" and/or "non-critical")`,
    );
  }
  return severities;
}

/**
 * Loads the parts of Config that are safe and sensible to source from the
 * environment: secrets (apiKey, githubToken), which should never appear in
 * process argv (visible via `ps`/`/proc`); maxTestCommandCalls, a minor
 * operational knob; and testCommand, which must reach the `pi` child
 * process's own loadConfig() call (see pi-extension-entry.ts) and so can't
 * be a CLI-arg-only value the way provider/model/thinking are. Everything
 * else (provider, model, failOn, postSeverities, thinking) is deliberately
 * NOT read here — those are set only via CLI arguments in cli.ts, each with
 * its own fixed default below, so `vette-review --help` is the single
 * source of truth for how to configure a run rather than a mix of flags and
 * implicit env lookups.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiKey = env.PI_API_KEY ?? readEnvOrInput(env, "api-key");
  const githubToken = env.GH_TOKEN ?? env.GITHUB_TOKEN ?? readEnvOrInput(env, "github-token");

  const rawMaxCalls = env.VETTE_MAX_TEST_COMMAND_CALLS ?? readEnvOrInput(env, "max-test-command-calls") ?? "5";
  const maxTestCommandCalls = Number.parseInt(rawMaxCalls, 10);
  if (!Number.isFinite(maxTestCommandCalls) || maxTestCommandCalls < 0) {
    throw new ConfigError(`Invalid max-test-command-calls configuration: "${rawMaxCalls}"`);
  }

  const rawTestCommand = env.VETTE_TEST_COMMAND ?? readEnvOrInput(env, "test-command");
  if (rawTestCommand === undefined) {
    throw new ConfigError(
      "test-command is required (set the action's `test-command` input, or VETTE_TEST_COMMAND when running the CLI directly).",
    );
  }
  validateTestCommand(rawTestCommand);

  return {
    provider: undefined,
    model: DEFAULT_MODEL,
    apiKey,
    thinking: undefined,
    testCommand: rawTestCommand,
    failOn: DEFAULT_FAIL_ON,
    postSeverities: new Set(DEFAULT_POST_SEVERITIES),
    githubToken,
    maxTestCommandCalls,
  };
}
