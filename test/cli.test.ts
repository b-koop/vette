import { describe, it, expect } from "bun:test";
import { spawnSync } from "child_process";
import path from "path";
import fs from "fs";

describe("vette CLI", () => {
  function ensureBuilt(): void {
    const result = spawnSync("bun", ["run", "build"], { encoding: "utf8" });
    expect(result.status).toBe(0);
  }

  it("prints usage and exits with a usage error when required arguments are missing", () => {
    ensureBuilt();
    const result = spawnSync("node", [path.join(process.cwd(), "dist", "cli.js")], { encoding: "utf8" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
    expect(result.stderr).toContain("--repository <owner/repo>");
  });

  it("documents provider configuration without accepting API keys as arguments", () => {
    ensureBuilt();
    const result = spawnSync("node", [path.join(process.cwd(), "dist", "cli.js"), "--help"], { encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stderr).toContain("--provider <name>");
    expect(result.stderr).toContain("environment only");
  });
});
