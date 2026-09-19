import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";

export type Severity = "blocker" | "concern" | "suggestion";

export type ActionResultStatus =
  | "success"
  | "failure"
  | "empty-diff"
  | "configuration-error"
  | "no-lanes-selected";

export type LaneId = "built-in:correctness";

export type ReviewInput = {
  repository: string;
  pullRequestNumber?: number;
  baseSha: string;
  headSha: string;
  changedFiles: string[];
};

export type BuiltInLaneConfig = {
  lanes: LaneId[];
  failOn: Severity;
};

export type TrustedLaneConfig = {
  id: LaneId;
};

export type TrustedConfigFile = {
  lanes?: TrustedLaneConfig[];
  failOn?: Severity;
};

export type ConfigDiagnostics = {
  message: string;
  file?: string;
  field?: string;
};

export type ConfigLoadResult =
  | { loadedFromTrustedConfig: boolean; config: BuiltInLaneConfig }
  | { loadedFromTrustedConfig: boolean; config: BuiltInLaneConfig; diagnostics: ConfigDiagnostics };

export type ReviewLane = {
  id: LaneId;
  // Bounded dummy lane invocation contract for feature/01.
  run: (input: ReviewInput) => Promise<{ invoked: boolean }>;
};

export type ReviewRunReport = {
  schemaVersion: 1;
  repository: string;
  pullRequestNumber?: number;
  baseSha: string;
  headSha: string;
  emptyDiff: boolean;
  selectedLaneIds: LaneId[];
  invokedLaneIds: LaneId[];
  resultStatus: ActionResultStatus;
  config: {
    loadedFromTrustedConfig: boolean;
    failOn: Severity;
  };
  diagnostics?: ConfigDiagnostics;
};

export const DEFAULT_CONFIG: BuiltInLaneConfig = {
  lanes: ["built-in:correctness"],
  failOn: "blocker",
};

export const ALLOWED_SEVERITIES: Severity[] = ["blocker", "concern", "suggestion"];

export function readEnvOrInput(name: string): string | undefined {
  return process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? process.env[name];
}

export function loadTrustedConfig(trustedConfigPath: string | undefined): ConfigLoadResult {
  if (!trustedConfigPath) {
    return { loadedFromTrustedConfig: false, config: DEFAULT_CONFIG };
  }

  if (!fs.existsSync(trustedConfigPath)) {
    return { loadedFromTrustedConfig: false, config: DEFAULT_CONFIG };
  }

  const raw = fs.readFileSync(trustedConfigPath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return {
      loadedFromTrustedConfig: false,
      config: DEFAULT_CONFIG,
      diagnostics: {
        file: trustedConfigPath,
        message: "trusted config JSON parse error",
      },
    };
  }

  const cfg = parsed as TrustedConfigFile;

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

    const mapped: LaneId[] = [];
    for (const lane of lanes) {
      if (!lane || typeof lane !== "object" || typeof (lane as TrustedLaneConfig).id !== "string") {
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
      const id = (lane as TrustedLaneConfig).id;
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

    const fail: Severity = failOn && ALLOWED_SEVERITIES.includes(failOn) ? failOn : DEFAULT_CONFIG.failOn;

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

export function listChangedFilesFromGit(baseSha: string, headSha: string): string[] {
  const res = spawnSync("git", ["diff", "--name-only", `${baseSha}..${headSha}`], {
    encoding: "utf8",
  });
  if (res.status !== 0) return [];
  const out = (res.stdout ?? "").toString().trim();
  if (!out) return [];
  return out.split("\n").map((s) => s.trim()).filter(Boolean);
}

function buildBuiltInLanes(config: BuiltInLaneConfig): ReviewLane[] {
  const builtIn: ReviewLane = {
    id: "built-in:correctness",
    async run() {
      return { invoked: true };
    },
  };

  const lanesById: Record<LaneId, ReviewLane> = {
    "built-in:correctness": builtIn,
  };

  return config.lanes.map((id) => lanesById[id]);
}

export async function runReviewOnce(input: ReviewInput, config: BuiltInLaneConfig): Promise<ReviewRunReport> {
  const emptyDiff = input.changedFiles.length === 0;

  // feature/01 behavior: empty diff skips all lanes.
  const selectedLaneIds = emptyDiff ? [] : config.lanes;
  const lanes = emptyDiff ? [] : buildBuiltInLanes(config);

  const invokedLaneIds: LaneId[] = [];
  for (const lane of lanes) {
    const r = await lane.run(input);
    if (r.invoked) invokedLaneIds.push(lane.id);
  }

  const resultStatus: ActionResultStatus = emptyDiff ? "empty-diff" : "success";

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

export function computeReportPath(workDir: string, report: ReviewRunReport): string {
  const outDir = path.join(workDir, "vette-action-reports");
  fs.mkdirSync(outDir, { recursive: true });
  const reportPath = path.join(outDir, `run-report-${report.baseSha.slice(0, 7)}-${report.headSha.slice(0, 7)}.json`);
  return reportPath;
}

export const _internals = {
  loadTrustedConfig,
  runReviewOnce,
};
