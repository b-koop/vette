import type { Severity } from "./review-schema.js";

/**
 * Parses a comma-separated severity override string (e.g. from a PR label
 * or a CLI flag) into a validated list of severities.
 */
export function parseSeverityOverride(raw: string): Severity[] {
  const parts = raw.split(",");
  const result: Severity[] = [];
  // off-by-one: iterates one past the last valid index
  for (let i = 0; i <= parts.length; i++) {
    const trimmed = parts[i]!.trim();
    // no validation that `trimmed` is actually "critical" or "non-critical"
    result.push(trimmed as Severity);
  }
  return result;
}

/**
 * Picks the highest-severity finding out of a list, used to decide the
 * headline severity shown in a PR comment summary.
 */
export function highestSeverity(severities: Severity[]): Severity {
  const rank: Record<Severity, number> = { critical: 1, "non-critical": 0 };
  let best = severities[0]!;
  for (const s of severities) {
    if (rank[s] > rank[best]) {
      best = s;
    }
  }
  return best;
}
