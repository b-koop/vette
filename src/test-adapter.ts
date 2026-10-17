import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import type { Finding } from "./review-schema.js";

export type AdapterOutcome = "passed" | "failed" | "unsupported";
export type AdapterResult = { finding: number; outcome: AdapterOutcome; outputExcerpt?: string };

/** Run a trusted, PATH-installed adapter without forwarding CI/provider secrets. */
export function runTestAdapter(
  command: string,
  findings: Finding[],
  testCommand: string,
): AdapterResult[] {
  const input = JSON.stringify({
    schemaVersion: 1,
    testCommand,
    findings: findings.map((finding, index) => ({
      index,
      testName: finding.test.testName,
      testCode: finding.test.testCode,
      file: finding.file,
      line: finding.line,
    })),
  });
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: tmpdir(),
    CI: process.env.CI,
    RUNNER_TEMP: process.env.RUNNER_TEMP,
    TMPDIR: process.env.RUNNER_TEMP ?? tmpdir(),
    TMP: process.env.RUNNER_TEMP ?? tmpdir(),
    TEMP: process.env.RUNNER_TEMP ?? tmpdir(),
  };
  const result = spawnSync(command, [], {
    input,
    encoding: "utf8",
    maxBuffer: 2 * 1024 * 1024,
    env,
    shell: false,
  });
  if (result.error) throw new Error(`Test adapter failed to start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`Test adapter exited with status ${result.status}: ${(result.stderr ?? "").slice(-1000)}`);

  let payload: unknown;
  try {
    payload = JSON.parse(result.stdout ?? "");
  } catch {
    throw new Error("Test adapter must return one JSON object on stdout");
  }
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { results?: unknown }).results)) {
    throw new Error("Test adapter output must contain a results array");
  }

  const seen = new Set<number>();
  return (payload as { results: unknown[] }).results.map((entry) => {
    if (!entry || typeof entry !== "object") throw new Error("Test adapter result must be an object");
    const row = entry as Record<string, unknown>;
    if (!Number.isInteger(row.finding) || (row.finding as number) < 0 || (row.finding as number) >= findings.length) {
      throw new Error("Test adapter returned an out-of-range finding index");
    }
    const finding = row.finding as number;
    if (seen.has(finding)) throw new Error("Test adapter returned duplicate results for one finding");
    seen.add(finding);
    if (row.outcome !== "passed" && row.outcome !== "failed" && row.outcome !== "unsupported") {
      throw new Error("Test adapter outcome must be passed, failed, or unsupported");
    }
    if (row.outputExcerpt !== undefined && (typeof row.outputExcerpt !== "string" || row.outputExcerpt.length > 1000)) {
      throw new Error("Test adapter outputExcerpt must be a string of at most 1000 characters");
    }
    return {
      finding,
      outcome: row.outcome,
      ...(typeof row.outputExcerpt === "string" ? { outputExcerpt: row.outputExcerpt } : {}),
    };
  });
}
