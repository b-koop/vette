export type PiReviewSeverity = "critical" | "non-critical";

export type PiReviewFinding = {
  severity: PiReviewSeverity;
  comment: string;
  file?: string;
  line?: number;
};

export type PiReviewReport = {
  findings: PiReviewFinding[];
  summary?: string;
};

export class PiReviewMalformedOutputError extends Error {
  public readonly code: "MALFORMED_OUTPUT" | "INVALID_SCHEMA" | "NO_JSON_FOUND";
  constructor(code: PiReviewMalformedOutputError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

function isWhitespace(ch: string) {
  return ch === " " || ch === "\n" || ch === "\r" || ch === "\t" || ch === "\f";
}

function findJsonStarts(text: string): number[] {
  const starts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{" || ch === "[") starts.push(i);
  }
  return starts;
}

function findMatchingJsonEnd(text: string, startIndex: number): number {
  const startCh = text[startIndex];
  const endCh = startCh === "{" ? "}" : "]";

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "\"") {
        inString = false;
      }
      continue;
    }

    if (ch === "\"") {
      inString = true;
      continue;
    }

    if (ch === startCh) depth++;
    if (ch === endCh) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }

  return -1;
}

function jsonCandidates(assistantText: string): string[] {
  return findJsonStarts(assistantText)
    .map((start) => {
      const end = findMatchingJsonEnd(assistantText, start);
      return end < 0 ? null : assistantText.slice(start, end).trim();
    })
    .filter((candidate): candidate is string => candidate !== null);
}

export function extractJsonText(assistantText: string): string {
  const candidates = jsonCandidates(assistantText);
  if (candidates.length === 0) {
    throw new PiReviewMalformedOutputError(
      findJsonStarts(assistantText).length === 0 ? "NO_JSON_FOUND" : "MALFORMED_OUTPUT",
      "Unable to find a complete JSON object/array in assistant output",
    );
  }

  for (const candidate of candidates) {
    try {
      JSON.parse(candidate);
      return candidate;
    } catch {
      // Try a later JSON block; prose may contain bracketed text first.
    }
  }

  throw new PiReviewMalformedOutputError("MALFORMED_OUTPUT", "Failed to JSON.parse extracted payload");
}

export function parseJsonFromAssistantText(assistantText: string): unknown {
  const jsonText = extractJsonText(assistantText);
  return JSON.parse(jsonText);
}

export function classifyCriticalFindings(report: PiReviewReport): boolean {
  return report.findings.some((f) => f.severity === "critical");
}

export function validatePiReviewReport(value: unknown): PiReviewReport {
  const v = value as PiReviewReport;

  const isFinding = (x: any): x is PiReviewFinding => {
    if (!x || typeof x !== "object") return false;
    if (typeof x.comment !== "string" || x.comment.trim().length === 0) return false;
    if (x.severity !== "critical" && x.severity !== "non-critical") return false;
    if ("file" in x && x.file !== undefined && typeof x.file !== "string") return false;
    if ("line" in x && x.line !== undefined && typeof x.line !== "number") return false;
    return true;
  };

  if (!v || typeof v !== "object") {
    throw new PiReviewMalformedOutputError("INVALID_SCHEMA", "Output must be a JSON object");
  }

  if (!Array.isArray((v as any).findings)) {
    throw new PiReviewMalformedOutputError("INVALID_SCHEMA", "Output must contain a findings array");
  }

  const findings = (v as any).findings;
  if (!findings.every(isFinding)) {
    throw new PiReviewMalformedOutputError("INVALID_SCHEMA", "One or more findings entries failed validation");
  }

  const summary = (v as any).summary;
  if (summary !== undefined && (typeof summary !== "string" || summary.trim().length === 0)) {
    throw new PiReviewMalformedOutputError("INVALID_SCHEMA", "If provided, summary must be a non-empty string");
  }

  return { findings, summary };
}

export function parseAndValidatePiReviewReport(assistantText: string): PiReviewReport {
  const candidates = jsonCandidates(assistantText);
  if (candidates.length === 0) {
    throw new PiReviewMalformedOutputError(
      findJsonStarts(assistantText).length === 0 ? "NO_JSON_FOUND" : "MALFORMED_OUTPUT",
      "Unable to find a complete JSON object/array in assistant output",
    );
  }

  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      // Allow array-only output by wrapping it into the report shape.
      return validatePiReviewReport(Array.isArray(parsed) ? { findings: parsed } : parsed);
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError instanceof PiReviewMalformedOutputError) throw lastError;
  throw new PiReviewMalformedOutputError("MALFORMED_OUTPUT", "Failed to parse assistant output");
}
