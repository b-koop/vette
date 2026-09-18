import { validateConfiguredTestCommand } from "./test-command-allowlist.js";

export type FailOn = "critical" | "none";

export const ALLOWED_THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof ALLOWED_THINKING_LEVELS)[number];

export type Config = {
  provider: string | undefined;
  model: string;
  apiKey: string | undefined;
  thinking: ThinkingLevel;
  testCommand: string | undefined;
  failOn: FailOn;
  postSeverities: Set<"critical" | "non-critical">;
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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const provider = env.PI_PROVIDER ?? readEnvOrInput(env, "provider");

  const model =
    env.PI_MODEL ??
    readEnvOrInput(env, "model") ??
    "anthropic/claude-sonnet-5";

  const apiKey = env.PI_API_KEY ?? readEnvOrInput(env, "api-key");

  const rawTestCommand = env.VETTE_TEST_COMMAND ?? readEnvOrInput(env, "test-command");
  let testCommand: string | undefined;
  if (rawTestCommand !== undefined) {
    const check = validateConfiguredTestCommand(rawTestCommand);
    if (!check.allowed) {
      throw new ConfigError(`Invalid test-command configuration: ${check.reason}`);
    }
    testCommand = rawTestCommand;
  }

  const rawFailOn = env.VETTE_FAIL_ON ?? readEnvOrInput(env, "fail-on") ?? "critical";
  if (rawFailOn !== "critical" && rawFailOn !== "none") {
    throw new ConfigError(`Invalid fail-on configuration: "${rawFailOn}" (must be "critical" or "none")`);
  }
  const failOn: FailOn = rawFailOn;

  const rawPostSeverities =
    env.VETTE_POST_SEVERITIES ?? readEnvOrInput(env, "post-severities") ?? "critical,non-critical";
  const postSeverities = new Set(
    rawPostSeverities
      .split(",")
      .map((s) => s.trim())
      .filter((s): s is "critical" | "non-critical" => s === "critical" || s === "non-critical"),
  );

  const githubToken = env.GH_TOKEN ?? env.GITHUB_TOKEN ?? readEnvOrInput(env, "github-token");

  const rawMaxCalls = env.VETTE_MAX_TEST_COMMAND_CALLS ?? readEnvOrInput(env, "max-test-command-calls") ?? "5";
  const maxTestCommandCalls = Number.parseInt(rawMaxCalls, 10);
  if (!Number.isFinite(maxTestCommandCalls) || maxTestCommandCalls < 0) {
    throw new ConfigError(`Invalid max-test-command-calls configuration: "${rawMaxCalls}"`);
  }

  return {
    provider,
    model,
    apiKey,
    // Not env-driven like the rest of this config: `thinking` is set via the
    // --thinking CLI argument only (see cli.ts), defaulting to "medium" here
    // when that argument is omitted.
    thinking: "medium",
    testCommand,
    failOn,
    postSeverities,
    githubToken,
    maxTestCommandCalls,
  };
}

export function isValidThinkingLevel(value: string): value is ThinkingLevel {
  return (ALLOWED_THINKING_LEVELS as readonly string[]).includes(value);
}
