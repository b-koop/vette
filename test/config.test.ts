import { describe, expect, test } from "bun:test";
import { loadConfig, ConfigError, isValidThinkingLevel, ALLOWED_THINKING_LEVELS } from "../src/config.js";

function envWith(overrides: Record<string, string>): NodeJS.ProcessEnv {
  return { ...overrides } as NodeJS.ProcessEnv;
}

describe("loadConfig", () => {
  test("uses defaults when nothing is set", () => {
    const config = loadConfig(envWith({}));
    expect(config.provider).toBeUndefined();
    expect(config.model).toBe("anthropic/claude-sonnet-5");
    expect(config.apiKey).toBeUndefined();
    expect(config.testCommand).toBeUndefined();
    expect(config.failOn).toBe("critical");
    expect(config.postSeverities).toEqual(new Set(["critical", "non-critical"]));
    expect(config.maxTestCommandCalls).toBe(5);
    expect(config.thinking).toBe("medium");
  });

  test("thinking is not env/input-driven — it is set only via the --thinking CLI arg in cli.ts", () => {
    // Deliberately does NOT read INPUT_THINKING/PI_THINKING/VETTE_THINKING:
    // loadConfig always defaults it to "medium" regardless of env.
    const config = loadConfig(envWith({ INPUT_THINKING: "high", PI_THINKING: "high", VETTE_THINKING: "high" }));
    expect(config.thinking).toBe("medium");
  });

  test("reads provider and api-key from INPUT_ style env vars", () => {
    const config = loadConfig(
      envWith({ INPUT_PROVIDER: "openrouter", INPUT_MODEL: "z-ai/glm-latest", INPUT_API_KEY: "sk-or-test" }),
    );
    expect(config.provider).toBe("openrouter");
    expect(config.model).toBe("z-ai/glm-latest");
    expect(config.apiKey).toBe("sk-or-test");
  });

  test("reads provider and api-key from plain env vars for local invocation", () => {
    const config = loadConfig(envWith({ PI_PROVIDER: "openrouter", PI_API_KEY: "sk-or-test" }));
    expect(config.provider).toBe("openrouter");
    expect(config.apiKey).toBe("sk-or-test");
  });

  test("reads INPUT_ style env vars from GitHub Actions", () => {
    const config = loadConfig(envWith({ INPUT_MODEL: "openai/gpt-5", INPUT_TEST_COMMAND: "npm test" }));
    expect(config.model).toBe("openai/gpt-5");
    expect(config.testCommand).toBe("npm test");
  });

  test("reads plain env vars for local invocation", () => {
    const config = loadConfig(envWith({ PI_MODEL: "local/model", VETTE_TEST_COMMAND: "bun test" }));
    expect(config.model).toBe("local/model");
    expect(config.testCommand).toBe("bun test");
  });

  test("rejects an unsafe test command", () => {
    expect(() => loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test && rm -rf ." }))).toThrow(ConfigError);
  });

  test("rejects an invalid fail-on value", () => {
    expect(() => loadConfig(envWith({ VETTE_FAIL_ON: "blocker" }))).toThrow(ConfigError);
  });

  test("parses postSeverities into a set, dropping unknown values", () => {
    const config = loadConfig(envWith({ VETTE_POST_SEVERITIES: "critical,bogus" }));
    expect(config.postSeverities).toEqual(new Set(["critical"]));
  });

  test("prefers GH_TOKEN then GITHUB_TOKEN for github token", () => {
    expect(loadConfig(envWith({ GH_TOKEN: "a", GITHUB_TOKEN: "b" })).githubToken).toBe("a");
    expect(loadConfig(envWith({ GITHUB_TOKEN: "b" })).githubToken).toBe("b");
  });

  test("rejects a non-numeric max-test-command-calls", () => {
    expect(() => loadConfig(envWith({ VETTE_MAX_TEST_COMMAND_CALLS: "abc" }))).toThrow(ConfigError);
  });
});

describe("isValidThinkingLevel", () => {
  test("accepts every documented level", () => {
    for (const level of ALLOWED_THINKING_LEVELS) {
      expect(isValidThinkingLevel(level)).toBe(true);
    }
  });

  test("rejects an unknown level", () => {
    expect(isValidThinkingLevel("ultra")).toBe(false);
    expect(isValidThinkingLevel("")).toBe(false);
  });
});
