import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invokePi } from "../src/run-review.js";
import { loadConfig } from "../src/config.js";

describe("invokePi secret handling", () => {
  test("api key is forwarded via env, never placed on the pi child's command line", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-argv-"));
    const argvCapture = join(dir, "argv.txt");
    const envCapture = join(dir, "env.txt");
    // Fake `pi` executable that dumps its own argv and PI_API_KEY for inspection.
    writeFileSync(
      join(dir, "pi"),
      `#!/bin/sh\nprintf '%s' "$@" > ${JSON.stringify(argvCapture)}\nprintf '%s' "$PI_API_KEY" > ${JSON.stringify(envCapture)}\n`,
    );
    chmodSync(join(dir, "pi"), 0o755);

    const config = {
      ...loadConfig({ VETTE_TEST_COMMAND: "bun test" } as NodeJS.ProcessEnv),
      apiKey: "sk-secret-123",
    };

    invokePi("diff", config, "extension.js", { PATH: `${dir}:${process.env.PATH}` });

    expect(readFileSync(argvCapture, "utf8")).not.toContain("sk-secret-123");
    expect(readFileSync(envCapture, "utf8")).toBe("sk-secret-123");
  });
});
