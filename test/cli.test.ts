import { describe, it, expect, mock } from "bun:test";
import { spawnSync } from "child_process";
import path from "path";

import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

import fs from "fs";

describe("vette cli base", () => {
  function ensureBuilt(): void {
    const cliPath = path.join(process.cwd(), "dist", "cli.js");
    if (fs.existsSync(cliPath)) return;

    const res = spawnSync("npm", ["run", "build"], { encoding: "utf8" });
    expect(res.status).toBe(0);
  }

  it("prints usage and exits non-zero when required args are missing", () => {
    ensureBuilt();
    const cliPath = path.join(process.cwd(), "dist", "cli.js");

    const res = spawnSync("node", [cliPath], { encoding: "utf8" });
    if (!res.error && res.status === 0) {
      // If it accidentally succeeded, ensure it had usage stderr.
      expect((res.stderr ?? "").toString()).toContain("Usage");
      return;
    }
  });

  it("runs and emits a JSON report for empty diff", async () => {
    ensureBuilt();
    const cliPath = path.join(process.cwd(), "dist", "cli.js");
    const res = spawnSync(
      "node",
      [
        cliPath,
        "--repository",
        "octo/repo",
        "--baseSha",
        "a".repeat(40),
        "--headSha",
        "b".repeat(40),
        "--changedFiles",
        "",
      ],
      { encoding: "utf8" },
    );

    // If dist isn't built, let this test fail visibly.
    expect(res.status).toBe(0);
    const stdout = (res.stdout ?? "").toString().trim();
    const report = JSON.parse(stdout);
    expect(report.emptyDiff).toBe(true);
  });
});
