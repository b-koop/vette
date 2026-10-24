import { describe, it, expect, beforeAll } from "bun:test";
import { spawnSync } from "child_process";
import path from "path";

describe("vette CLI", () => {
  beforeAll(() => {
    const result = spawnSync("bun", ["run", "build"], { encoding: "utf8" });
    expect(result.status).toBe(0);
  }, { timeout: 60_000 });

  it("prints usage and exits with a usage error when required arguments are missing", () => {
    const result = spawnSync("node", [path.join(process.cwd(), "dist", "cli.js")], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
    expect(result.stderr).toContain("--repository <owner/repo>");
  });

  it("documents provider configuration without accepting API keys as arguments", () => {
    const result = spawnSync("node", [path.join(process.cwd(), "dist", "cli.js"), "--help"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("--provider <name>");
    expect(result.stderr).toContain("environment only");
  });
});
