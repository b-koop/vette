import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
export const DEFAULT_CONFIG = {
    lanes: ["built-in:correctness"],
    failOn: "blocker",
};
export const ALLOWED_SEVERITIES = ["blocker", "concern", "suggestion"];
export function readEnvOrInput(name) {
    return process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? process.env[name];
}
export function loadTrustedConfig(trustedConfigPath) {
    if (!trustedConfigPath) {
        return { loadedFromTrustedConfig: false, config: DEFAULT_CONFIG };
    }
    if (!fs.existsSync(trustedConfigPath)) {
        return { loadedFromTrustedConfig: false, config: DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(trustedConfigPath, "utf8");
    let parsed;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        return {
            loadedFromTrustedConfig: false,
            config: DEFAULT_CONFIG,
            diagnostics: {
                file: trustedConfigPath,
                message: "trusted config JSON parse error",
            },
        };
    }
    const cfg = parsed;
    // Strict validation: only known shape allowed.
    const lanes = cfg.lanes;
    const failOn = cfg.failOn;
    if (lanes !== undefined) {
        if (!Array.isArray(lanes)) {
            return {
                loadedFromTrustedConfig: false,
                config: DEFAULT_CONFIG,
                diagnostics: {
                    file: trustedConfigPath,
                    field: "lanes",
                    message: "lanes must be an array",
                },
            };
        }
        const mapped = [];
        for (const lane of lanes) {
            if (!lane || typeof lane !== "object" || typeof lane.id !== "string") {
                return {
                    loadedFromTrustedConfig: false,
                    config: DEFAULT_CONFIG,
                    diagnostics: {
                        file: trustedConfigPath,
                        field: "lanes[].id",
                        message: "lane id is required",
                    },
                };
            }
            const id = lane.id;
            if (id !== "built-in:correctness") {
                return {
                    loadedFromTrustedConfig: false,
                    config: DEFAULT_CONFIG,
                    diagnostics: {
                        file: trustedConfigPath,
                        field: "lanes[].id",
                        message: `unknown lane id: ${id}`,
                    },
                };
            }
            mapped.push(id);
        }
        const set = new Set(mapped);
        if (set.size !== mapped.length) {
            return {
                loadedFromTrustedConfig: false,
                config: DEFAULT_CONFIG,
                diagnostics: {
                    file: trustedConfigPath,
                    field: "lanes",
                    message: "duplicate lane ids",
                },
            };
        }
        const fail = failOn && ALLOWED_SEVERITIES.includes(failOn) ? failOn : DEFAULT_CONFIG.failOn;
        return {
            loadedFromTrustedConfig: true,
            config: {
                lanes: mapped,
                failOn: fail,
            },
        };
    }
    if (failOn !== undefined) {
        if (!ALLOWED_SEVERITIES.includes(failOn)) {
            return {
                loadedFromTrustedConfig: false,
                config: DEFAULT_CONFIG,
                diagnostics: {
                    file: trustedConfigPath,
                    field: "failOn",
                    message: `invalid failOn: ${failOn}`,
                },
            };
        }
        return {
            loadedFromTrustedConfig: true,
            config: {
                lanes: DEFAULT_CONFIG.lanes,
                failOn,
            },
        };
    }
    return { loadedFromTrustedConfig: true, config: DEFAULT_CONFIG };
}
export function listChangedFilesFromGit(baseSha, headSha) {
    const res = spawnSync("git", ["diff", "--name-only", `${baseSha}..${headSha}`], {
        encoding: "utf8",
    });
    if (res.status !== 0)
        return [];
    const out = (res.stdout ?? "").toString().trim();
    if (!out)
        return [];
    return out.split("\n").map((s) => s.trim()).filter(Boolean);
}
function buildBuiltInLanes(config) {
    const builtIn = {
        id: "built-in:correctness",
        async run() {
            return { invoked: true };
        },
    };
    const lanesById = {
        "built-in:correctness": builtIn,
    };
    return config.lanes.map((id) => lanesById[id]);
}
export async function runReviewOnce(input, config) {
    const emptyDiff = input.changedFiles.length === 0;
    // feature/01 behavior: empty diff skips all lanes.
    const selectedLaneIds = emptyDiff ? [] : config.lanes;
    const lanes = emptyDiff ? [] : buildBuiltInLanes(config);
    const invokedLaneIds = [];
    for (const lane of lanes) {
        const r = await lane.run(input);
        if (r.invoked)
            invokedLaneIds.push(lane.id);
    }
    const resultStatus = emptyDiff ? "empty-diff" : "success";
    return {
        schemaVersion: 1,
        repository: input.repository,
        pullRequestNumber: input.pullRequestNumber,
        baseSha: input.baseSha,
        headSha: input.headSha,
        emptyDiff,
        selectedLaneIds,
        invokedLaneIds,
        resultStatus,
        config: {
            loadedFromTrustedConfig: true,
            failOn: config.failOn,
        },
    };
}
export function computeReportPath(workDir, report) {
    const outDir = path.join(workDir, "vette-action-reports");
    fs.mkdirSync(outDir, { recursive: true });
    const reportPath = path.join(outDir, `run-report-${report.baseSha.slice(0, 7)}-${report.headSha.slice(0, 7)}.json`);
    return reportPath;
}
export const _internals = {
    loadTrustedConfig,
    runReviewOnce,
};
