import { describe, expect, test } from "bun:test";
import {
  loadConfig,
  ConfigError,
  isValidThinkingLevel,
  isValidFailOn,
  validateTestCommand,
  parsePostSeverities,
  ALLOWED_THINKING_LEVELS,
  ALLOWED_FAIL_ON,
} from "../src/config.js";

function envWith(overrides: Record<string, string>): NodeJS.ProcessEnv {
  return { ...overrides } as NodeJS.ProcessEnv;
}

describe("loadConfig", () => {
  test("uses fixed defaults when nothing but test-command is set", () => {
    const config = loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test" }));
    expect(config.provider).toBeUndefined();
    expect(config.model).toBe("anthropic/claude-sonnet-5");
    expect(config.apiKey).toBeUndefined();
    expect(config.testCommand).toBe("npm test");
    expect(config.failOn).toBe("critical");
    expect(config.postSeverities).toEqual(new Set(["critical", "non-critical"]));
    // Unset, not "medium": --thinking is only passed to pi when the caller
    // explicitly asks for a level, so an unconfigured run doesn't force one.
    expect(config.thinking).toBeUndefined();
  });

  test("provider, model, thinking, failOn, and postSeverities are not env/input-driven", () => {
    // These are set only via CLI arguments in cli.ts (see --help); loadConfig
    // always returns its fixed defaults for them regardless of env.
    const config = loadConfig(
      envWith({
        VETTE_TEST_COMMAND: "npm test",
        INPUT_PROVIDER: "openrouter",
        PI_PROVIDER: "openrouter",
        INPUT_MODEL: "z-ai/glm-latest",
        PI_MODEL: "z-ai/glm-latest",
        INPUT_THINKING: "high",
        VETTE_THINKING: "high",
        INPUT_FAIL_ON: "none",
        VETTE_FAIL_ON: "none",
        INPUT_POST_SEVERITIES: "critical",
        VETTE_POST_SEVERITIES: "critical",
      }),
    );
    expect(config.provider).toBeUndefined();
    expect(config.model).toBe("anthropic/claude-sonnet-5");
    expect(config.thinking).toBeUndefined();
    expect(config.failOn).toBe("critical");
    expect(config.postSeverities).toEqual(new Set(["critical", "non-critical"]));
  });

  test("reads testCommand from env/input for the isolated adapter context", () => {
    expect(loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test" })).testCommand).toBe("npm test");
    expect(loadConfig(envWith({ INPUT_TEST_COMMAND: "bun test" })).testCommand).toBe("bun test");
  });

  test("accepts only a PATH executable name for the isolated test adapter", () => {
    expect(loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", VETTE_TEST_ADAPTER: "vette-test-adapter" })).testAdapter).toBe("vette-test-adapter");
    expect(() => loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", VETTE_TEST_ADAPTER: "./run-adapter.sh" }))).toThrow(ConfigError);
    expect(() => loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", VETTE_TEST_ADAPTER: "adapter --unsafe" }))).toThrow(ConfigError);
  });

  test("hard-errors when test-command is missing", () => {
    expect(() => loadConfig(envWith({}))).toThrow(ConfigError);
  });

  test("hard-errors when test-command is invalid", () => {
    expect(() => loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test && rm -rf ." }))).toThrow(ConfigError);
  });

  test("reads apiKey from env only (never a CLI argument, to avoid secrets in process listings)", () => {
    expect(loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", INPUT_API_KEY: "sk-test" })).apiKey).toBe("sk-test");
    expect(loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", PI_API_KEY: "sk-test" })).apiKey).toBe("sk-test");
  });

  test("prefers GH_TOKEN then GITHUB_TOKEN for github token", () => {
    expect(loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", GH_TOKEN: "a", GITHUB_TOKEN: "b" })).githubToken).toBe(
      "a",
    );
    expect(loadConfig(envWith({ VETTE_TEST_COMMAND: "npm test", GITHUB_TOKEN: "b" })).githubToken).toBe("b");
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

describe("isValidFailOn", () => {
  test("accepts every documented level", () => {
    for (const level of ALLOWED_FAIL_ON) {
      expect(isValidFailOn(level)).toBe(true);
    }
  });

  test("rejects an unknown level", () => {
    expect(isValidFailOn("blocker")).toBe(false);
  });
});

describe("validateTestCommand", () => {
  test("accepts a plain command", () => {
    expect(() => validateTestCommand("npm test")).not.toThrow();
  });

  test("rejects a command with shell metacharacters", () => {
    expect(() => validateTestCommand("npm test && rm -rf .")).toThrow(ConfigError);
  });
});

describe("parsePostSeverities", () => {
  test("parses a comma-separated list into a set", () => {
    expect(parsePostSeverities("critical,non-critical")).toEqual(new Set(["critical", "non-critical"]));
  });

  test("drops unknown values but keeps any valid ones", () => {
    expect(parsePostSeverities("critical,bogus")).toEqual(new Set(["critical"]));
  });

  test("throws when no valid severity remains", () => {
    expect(() => parsePostSeverities("bogus")).toThrow(ConfigError);
    expect(() => parsePostSeverities("critcial")).toThrow(ConfigError);
    expect(() => parsePostSeverities("")).toThrow(ConfigError);
  });
});
