import { ReviewOutputError, parseJsonFromAssistantText } from "./json-extract.js";

export type Severity = "critical" | "non-critical";

export const ALLOWED_SEVERITIES: Severity[] = ["critical", "non-critical"];

export const MAX_TEST_CODE_LENGTH = 4000;
export const MAX_OUTPUT_EXCERPT_LENGTH = 1000;
export const MAX_COMMENT_LENGTH = 4000;

export type ExecutedTestEvidence = {
  status: "executed";
  testName: string;
  testCode: string;
  command: string;
  outcome?: "passed" | "failed";
  outputExcerpt?: string;
};

export type SuggestedTestEvidence = {
  status: "suggested";
  testName: string;
  testCode: string;
};

export type TestEvidence = ExecutedTestEvidence | SuggestedTestEvidence;

export type Finding = {
  severity: Severity;
  comment: string;
  file?: string;
  line?: number;
  test: TestEvidence;
};

export type ReviewReport = {
  summary?: string;
  findings: Finding[];
};

export type ReviewStage = "discovered" | "deduplicated" | "validated" | "published";
export type ReviewJournal = {
  get(stage: ReviewStage): Promise<ReviewReport | undefined>;
  save(stage: ReviewStage, report: ReviewReport): Promise<void>;
};

function isNonEmptyString(x: unknown): x is string {
  return typeof x === "string" && x.trim().length > 0;
}

function isTestEvidence(x: unknown): x is TestEvidence {
  if (!x || typeof x !== "object") return false;
  const v = x as Record<string, unknown>;

  if (!isNonEmptyString(v.testName)) return false;
  if (!isNonEmptyString(v.testCode)) return false;
  if (typeof v.testCode === "string" && v.testCode.length > MAX_TEST_CODE_LENGTH) return false;

  if (v.status === "executed") {
    if (!isNonEmptyString(v.command)) return false;
    if (v.outcome !== undefined && v.outcome !== "passed" && v.outcome !== "failed") return false;
    if ("outputExcerpt" in v && v.outputExcerpt !== undefined) {
      if (typeof v.outputExcerpt !== "string") return false;
      if (v.outputExcerpt.length > MAX_OUTPUT_EXCERPT_LENGTH) return false;
    }
    // executed evidence must not carry unrelated fields that don't belong to "suggested"
    return true;
  }

  if (v.status === "suggested") {
    // suggested evidence must not claim execution-only fields
    if ("command" in v && v.command !== undefined) return false;
    if ("outputExcerpt" in v && v.outputExcerpt !== undefined) return false;
    return true;
  }

  return false;
}

function isFinding(x: unknown): x is Finding {
  if (!x || typeof x !== "object") return false;
  const v = x as Record<string, unknown>;

  if (!isNonEmptyString(v.comment)) return false;
  if (v.comment.length > MAX_COMMENT_LENGTH) return false;
  if (v.severity !== "critical" && v.severity !== "non-critical") return false;
  if ("file" in v && v.file !== undefined && typeof v.file !== "string") return false;
  if ("line" in v && v.line !== undefined && typeof v.line !== "number") return false;
  if (!isTestEvidence(v.test)) return false;

  return true;
}

export function validateReviewReport(value: unknown): ReviewReport {
  const v = value as ReviewReport;

  if (!v || typeof v !== "object") {
    throw new ReviewOutputError("INVALID_SCHEMA", "Output must be a JSON object");
  }

  if (!Array.isArray((v as Record<string, unknown>).findings)) {
    throw new ReviewOutputError("INVALID_SCHEMA", "Output must contain a findings array");
  }

  const findings = (v as Record<string, unknown>).findings as unknown[];
  if (!findings.every(isFinding)) {
    throw new ReviewOutputError(
      "INVALID_SCHEMA",
      "One or more findings failed validation (every finding requires a valid, correctly-shaped `test` object)",
    );
  }

  const summary = (v as Record<string, unknown>).summary;
  if (summary !== undefined && (typeof summary !== "string" || summary.trim().length === 0)) {
    throw new ReviewOutputError("INVALID_SCHEMA", "If provided, summary must be a non-empty string");
  }

  return { findings: findings as Finding[], summary: summary as string | undefined };
}

export function parseAndValidateReviewReport(assistantText: string): ReviewReport {
  const parsed = parseJsonFromAssistantText(assistantText);

  // Allow bare top-level array output by wrapping it into the report shape.
  if (Array.isArray(parsed)) {
    return validateReviewReport({ findings: parsed });
  }

  return validateReviewReport(parsed);
}

export function hasCriticalFindings(report: ReviewReport): boolean {
  return report.findings.some((f) => f.severity === "critical");
}
