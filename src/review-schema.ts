import { z } from "zod";
import { ReviewOutputError, parseJsonFromAssistantText } from "./json-extract.js";

export const MAX_TEST_CODE_LENGTH = 4000;
export const MAX_OUTPUT_EXCERPT_LENGTH = 1000;
export const MAX_COMMENT_LENGTH = 4000;
export const SeveritySchema = z.enum(["critical", "non-critical"]);
export type Severity = z.infer<typeof SeveritySchema>;

const nonEmpty = z.string().trim().min(1);
const testBase = {
  testName: nonEmpty,
  testCode: z.string().min(1).max(MAX_TEST_CODE_LENGTH),
};
export const ExecutedTestEvidenceSchema = z.object({
  status: z.literal("executed"), ...testBase, command: nonEmpty,
  outcome: z.enum(["passed", "failed"]).optional(),
  outputExcerpt: z.string().max(MAX_OUTPUT_EXCERPT_LENGTH).optional(),
}).strict();
export const SuggestedTestEvidenceSchema = z.object({ status: z.literal("suggested"), ...testBase }).strict();
export const TestEvidenceSchema = z.discriminatedUnion("status", [SuggestedTestEvidenceSchema, ExecutedTestEvidenceSchema]);
export type ExecutedTestEvidence = z.infer<typeof ExecutedTestEvidenceSchema>;
export type SuggestedTestEvidence = z.infer<typeof SuggestedTestEvidenceSchema>;
export type TestEvidence = z.infer<typeof TestEvidenceSchema>;

const findingBase = {
  severity: z.enum(["critical", "non-critical"]),
  title: nonEmpty,
  comment: nonEmpty.max(MAX_COMMENT_LENGTH),
  discovery: nonEmpty,
  test: TestEvidenceSchema,
};
export const FindingSchema = z.object({
  ...findingBase,
  file: z.string().optional(),
  line: z.number().int().positive().optional(),
  startLine: z.number().int().positive().optional(),
  startSide: z.enum(["LEFT", "RIGHT"]).optional(),
  side: z.enum(["LEFT", "RIGHT"]).optional(),
}).strict().superRefine((finding, ctx) => {
  const hasAnyRange = finding.startLine !== undefined || finding.startSide !== undefined || finding.side !== undefined;
  if (hasAnyRange && (finding.line === undefined || finding.startLine === undefined || finding.startSide === undefined || finding.side === undefined)) {
    ctx.addIssue({ code: "custom", message: "Ranged locations require startLine, line, startSide, and side" });
  }
  if (finding.line !== undefined && finding.startLine !== undefined && finding.startLine > finding.line) {
    ctx.addIssue({ code: "custom", message: "startLine must not exceed line" });
  }
  if ((finding.line !== undefined || hasAnyRange) && !finding.file) ctx.addIssue({ code: "custom", message: "Located findings require a file" });
});
export const ReviewReportSchema = z.object({ summary: nonEmpty.optional(), findings: z.array(FindingSchema) }).strict();
export type Finding = z.infer<typeof FindingSchema>;
export type ReviewReport = z.infer<typeof ReviewReportSchema>;

export type ReviewStage = "discovered" | "deduplicated" | "validated" | "published";
export type ReviewJournal = {
  get(stage: ReviewStage): Promise<ReviewReport | undefined>;
  save(stage: ReviewStage, report: ReviewReport): Promise<void>;
};

export function validateFinding(value: unknown): Finding {
  const result = FindingSchema.safeParse(value);
  if (!result.success) throw new ReviewOutputError("INVALID_SCHEMA", result.error.message);
  return result.data;
}

export function validateReviewReport(value: unknown): ReviewReport {
  const input = Array.isArray(value) ? { findings: value } : value;
  const result = ReviewReportSchema.safeParse(input);
  if (!result.success) throw new ReviewOutputError("INVALID_SCHEMA", result.error.message);
  return result.data;
}

export function parseAndValidateReviewReport(assistantText: string): ReviewReport {
  return validateReviewReport(parseJsonFromAssistantText(assistantText));
}

export function hasCriticalFindings(report: ReviewReport): boolean {
  return report.findings.some((f) => f.severity === "critical");
}
