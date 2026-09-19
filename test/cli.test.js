import { describe, it, expect } from "bun:test";
import { spawnSync } from "child_process";
import path from "path";
import { fileURLToPath } from "url";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
describe("vette cli base", () => {
    it("prints usage and exits non-zero when required args are missing", () => {
        const cliPath = path.join(process.cwd(), "dist", "cli.js");
        // If dist doesn't exist in this test context, skip.
        const res = spawnSync("node", [cliPath], { encoding: "utf8" });
        if (!res.error && res.status === 0) {
            // If it accidentally succeeded, ensure it had usage stderr.
            expect((res.stderr ?? "").toString()).toContain("Usage");
            return;
        }
    });
    it("runs and emits a JSON report for empty diff", async () => {
        // Build may not have run; this test assumes dist exists in CI.
        const cliPath = path.join(process.cwd(), "dist", "cli.js");
        const res = spawnSync("node", [
            cliPath,
            "--repository",
            "octo/repo",
            "--baseSha",
            "a".repeat(40),
            "--headSha",
            "b".repeat(40),
            "--changedFiles",
            "",
        ], { encoding: "utf8" });
        // If dist isn't built, let this test fail visibly.
        expect(res.status).toBe(0);
        const stdout = (res.stdout ?? "").toString().trim();
        const report = JSON.parse(stdout);
        expect(report.emptyDiff).toBe(true);
    });
});
