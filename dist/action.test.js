import { describe, it, expect } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
// Import non-main helpers by direct path.
import { _internals, } from "./action-runtime-internals.js";
describe("vette action config + empty diff", () => {
    it("uses built-in defaults when trusted config is absent", () => {
        const tmp = path.join(os.tmpdir(), `vette-action-${Date.now()}`);
        const res = _internals.loadTrustedConfig(undefined);
        expect(res.loadedFromTrustedConfig).toBe(false);
        expect(res.config.lanes).toEqual(["built-in:correctness"]);
    });
    it("fails closed on malformed trusted config with file/field context", () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vette-action-"));
        const cfgPath = path.join(tmpDir, "trusted-config.json");
        fs.writeFileSync(cfgPath, "{ not json", "utf8");
        const res = _internals.loadTrustedConfig(cfgPath);
        expect(res.loadedFromTrustedConfig).toBe(false);
        expect(res.diagnostics?.file).toBe(cfgPath);
    });
    it("skips all review lanes for empty diff and returns configured empty-diff result", async () => {
        const report = await _internals.runReviewOnce({
            repository: "octo/repo",
            pullRequestNumber: 1,
            baseSha: "a".repeat(40),
            headSha: "b".repeat(40),
            changedFiles: [],
        }, { lanes: ["built-in:correctness"], failOn: "blocker" });
        expect(report.emptyDiff).toBe(true);
        expect(report.selectedLaneIds).toEqual([]);
        expect(report.invokedLaneIds).toEqual([]);
    });
});
