import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";

const CLI = path.join(import.meta.dir, "..", "src", "cli.ts");

function runCli(args: string[]): { status: number | null; stderr: string } {
  const res = spawnSync("bun", ["run", CLI, ...args], {
    encoding: "utf8",
    env: { ...process.env, VETTE_TEST_COMMAND: "bun test" },
  });
  return { status: res.status, stderr: res.stderr ?? "" };
}

describe("cli argument parsing", () => {
  const base = ["--repository", "o/r", "--baseSha", "a", "--headSha", "b"];

  test("rejects a flag with no following value", () => {
    const { status, stderr } = runCli([...base, "--thinking"]);
    expect(status).toBe(2);
    expect(stderr).toContain("--thinking requires a value");
  });

  test("rejects a flag whose value is itself flag-shaped, instead of swallowing the next flag", () => {
    const { status, stderr } = runCli([...base, "--model", "--fail-on", "none"]);
    expect(status).toBe(2);
    expect(stderr).toContain("--model requires a value");
  });

  test("rejects an empty flag value", () => {
    const { status, stderr } = runCli([...base, "--model", ""]);
    expect(status).toBe(2);
    expect(stderr).toContain("--model requires a value");
  });
});
