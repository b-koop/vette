import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invokePi, resolveApiKeyEnvVar } from "../src/run-review.js";
import { loadConfig } from "../src/config.js";

function fakePi(dir: string): { argvCapture: string; envCapture: (name: string) => string } {
  const argvCapture = join(dir, "argv.txt");
  writeFileSync(
    join(dir, "pi"),
    [
      "#!/bin/sh",
      `printf '%s' "$@" > ${JSON.stringify(argvCapture)}`,
      // Dump every env var pi might read the key from, one per line as NAME=value.
      "env > " + JSON.stringify(join(dir, "env.txt")),
    ].join("\n") + "\n",
  );
  chmodSync(join(dir, "pi"), 0o755);
  return {
    argvCapture,
    envCapture: (name: string) => {
      const line = readFileSync(join(dir, "env.txt"), "utf8")
        .split("\n")
        .find((l) => l.startsWith(`${name}=`));
      return line ? line.slice(name.length + 1) : "";
    },
  };
}

describe("resolveApiKeyEnvVar", () => {
  test("maps a known provider slug (explicit or from the model prefix) to pi's env var", () => {
    expect(
      resolveApiKeyEnvVar({ provider: undefined, model: "anthropic/claude-sonnet-5" } as any),
    ).toBe("ANTHROPIC_API_KEY");
    expect(resolveApiKeyEnvVar({ provider: "openrouter", model: "z-ai/glm-latest" } as any)).toBe(
      "OPENROUTER_API_KEY",
    );
  });

  test("returns undefined for a provider with no known env var mapping", () => {
    expect(resolveApiKeyEnvVar({ provider: "some-custom-provider", model: "x" } as any)).toBeUndefined();
  });
});

describe("invokePi secret handling", () => {
  test("api key for a mapped provider (default anthropic) is forwarded via its env var, never argv", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-argv-"));
    const { argvCapture, envCapture } = fakePi(dir);

    const config = { ...loadConfig({ VETTE_TEST_COMMAND: "bun test" } as NodeJS.ProcessEnv), apiKey: "sk-secret-123" };

    invokePi("diff", config, "extension.js", { PATH: `${dir}:${process.env.PATH}` });

    expect(readFileSync(argvCapture, "utf8")).not.toContain("sk-secret-123");
    expect(envCapture("ANTHROPIC_API_KEY")).toBe("sk-secret-123");
  });

  test("api key for an unmapped/custom provider falls back to --api-key argv so it still works", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-argv-fallback-"));
    const { argvCapture } = fakePi(dir);

    const config = {
      ...loadConfig({ VETTE_TEST_COMMAND: "bun test" } as NodeJS.ProcessEnv),
      provider: "some-custom-provider",
      apiKey: "sk-secret-456",
    };

    invokePi("diff", config, "extension.js", { PATH: `${dir}:${process.env.PATH}` });

    expect(readFileSync(argvCapture, "utf8")).toContain("sk-secret-456");
  });
});
