import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTestAdapter } from "../src/test-adapter.js";
import type { Finding } from "../src/review-schema.js";

const finding: Finding = {
  severity: "critical",
  title: "The saved selection should remain visible, but it disappears after reopening.",
  comment: "The saved selection should remain visible after reopening.",
  discovery: "Found by tracing saved-selection restoration in the changed code.",
  test: { status: "suggested", testName: "saved selection remains visible after reopening", testCode: "expect(savedSelection).toBeVisible()" },
};

describe("runTestAdapter", () => {
  test("passes finding code to a PATH adapter without forwarding provider or GitHub secrets", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-adapter-"));
    const inputPath = join(dir, "input.json");
    const executable = join(dir, "isolated-test-adapter");
    writeFileSync(executable, [
      "#!/bin/sh",
      'if [ -n "${ANTHROPIC_API_KEY:-}${OPENROUTER_API_KEY:-}${OPENAI_API_KEY:-}${GH_TOKEN:-}${GITHUB_TOKEN:-}" ]; then exit 8; fi',
      `cat > ${JSON.stringify(inputPath)}`,
      `printf '%s' '{"results":[{"finding":0,"outcome":"failed","outputExcerpt":"Assertion failed as expected"}]}'`,
    ].join("\n") + "\n");
    chmodSync(executable, 0o755);

    const priorPath = process.env.PATH;
    const priorSecrets = Object.fromEntries(["ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "GH_TOKEN", "GITHUB_TOKEN"].map((name) => [name, process.env[name]]));
    process.env.PATH = `${dir}:${priorPath ?? ""}`;
    for (const name of Object.keys(priorSecrets)) process.env[name] = "test-only-not-a-credential";
    try {
      const results = runTestAdapter("isolated-test-adapter", [finding], "bun test");
      const input = JSON.parse(readFileSync(inputPath, "utf8"));
      expect(input.schemaVersion).toBe(1);
      expect(input.testCommand).toBe("bun test");
      expect(input.findings[0].testCode).toBe(finding.test.testCode);
      expect(results).toEqual([{ finding: 0, outcome: "failed", outputExcerpt: "Assertion failed as expected" }]);
    } finally {
      process.env.PATH = priorPath;
      for (const [name, value] of Object.entries(priorSecrets)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  test("rejects malformed adapter output and invalid finding references", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-adapter-invalid-"));
    const executable = join(dir, "bad-adapter");
    writeFileSync(executable, "#!/bin/sh\nprintf '%s' '{\"results\":[{\"finding\":2,\"outcome\":\"passed\"}]}'\n");
    chmodSync(executable, 0o755);
    const priorPath = process.env.PATH;
    process.env.PATH = `${dir}:${priorPath ?? ""}`;
    try {
      expect(() => runTestAdapter("bad-adapter", [finding], "bun test")).toThrow(/out-of-range/);
    } finally {
      process.env.PATH = priorPath;
    }
  });
});
