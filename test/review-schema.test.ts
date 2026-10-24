import { describe, expect, test } from "bun:test";
import {
  validateReviewReport,
  parseAndValidateReviewReport,
  hasCriticalFindings,
  MAX_TEST_CODE_LENGTH,
} from "../src/review-schema.js";
import { ReviewOutputError } from "../src/json-extract.js";

const executedFinding = {
  severity: "critical" as const,
  title: "Negative quantities should be rejected, but applyDiscount accepts them.",
  comment: "Rejects negative quantity in discount calculation.",
  discovery: "Found by tracing applyDiscount's input handling in the changed diff.",
  file: "src/billing/discount.ts",
  line: 47,
  test: {
    status: "executed" as const,
    testName: "rejects negative quantity in applyDiscount()",
    testCode: 'test("rejects negative quantity", () => { expect(() => applyDiscount(-1)).toThrow(); });',
    command: "npm test",
    outputExcerpt: "FAIL src/billing/discount.test.ts",
  },
};

const suggestedFinding = {
  severity: "non-critical" as const,
  title: "NaN should have a display fallback, but formatCurrency returns NaN.",
  comment: "formatCurrency does not handle NaN",
  discovery: "Found by inspecting the formatter's handling of numeric inputs.",
  test: {
    status: "suggested" as const,
    testName: "formatCurrency returns '-' for NaN input",
    testCode: "test(\"NaN\", () => { expect(formatCurrency(NaN)).toBe('-'); });",
  },
};

describe("validateReviewReport", () => {
  test("accepts a report with executed and suggested findings", () => {
    const report = validateReviewReport({ findings: [executedFinding, suggestedFinding] });
    expect(report.findings.length).toBe(2);
  });

  test("rejects a finding missing the test field", () => {
    const { test: _omit, ...withoutTest } = executedFinding;
    expect(() => validateReviewReport({ findings: [withoutTest] })).toThrow(ReviewOutputError);
  });

  test("rejects executed test evidence missing command", () => {
    const bad = { ...executedFinding, test: { status: "executed", testName: "x", testCode: "y" } };
    expect(() => validateReviewReport({ findings: [bad] })).toThrow(ReviewOutputError);
  });

  test("rejects suggested test evidence that claims a command", () => {
    const bad = {
      ...suggestedFinding,
      test: { status: "suggested", testName: "x", testCode: "y", command: "npm test" },
    };
    expect(() => validateReviewReport({ findings: [bad] })).toThrow(ReviewOutputError);
  });

  test("rejects test code over the length cap", () => {
    const bad = {
      ...suggestedFinding,
      test: { status: "suggested", testName: "x", testCode: "a".repeat(MAX_TEST_CODE_LENGTH + 1) },
    };
    expect(() => validateReviewReport({ findings: [bad] })).toThrow(ReviewOutputError);
  });

  test("rejects an unknown severity", () => {
    const bad = { ...executedFinding, severity: "blocker" };
    expect(() => validateReviewReport({ findings: [bad] })).toThrow(ReviewOutputError);
  });

  test("rejects a non-array findings field", () => {
    expect(() => validateReviewReport({ findings: "nope" })).toThrow(ReviewOutputError);
  });

  test("rejects partial, reversed, or invalid-sided changed-line ranges", () => {
    const valid = { ...suggestedFinding, file: "src/a.ts", startLine: 3, line: 4, startSide: "RIGHT", side: "RIGHT" };
    expect(() => validateReviewReport({ findings: [{ ...valid, startSide: undefined }] })).toThrow(ReviewOutputError);
    expect(() => validateReviewReport({ findings: [{ ...valid, startLine: 5 }] })).toThrow(ReviewOutputError);
    expect(() => validateReviewReport({ findings: [{ ...valid, side: "MIDDLE" }] })).toThrow(ReviewOutputError);
  });
  test("accepts an empty findings array", () => {
    const report = validateReviewReport({ findings: [] });
    expect(report.findings).toEqual([]);
  });
  test("accepts complete single-line and ranged locations", () => {
    expect(validateReviewReport({ findings: [{ ...suggestedFinding, file: "src/a.ts", line: 4 }] }).findings).toHaveLength(1);
    expect(validateReviewReport({ findings: [{ ...suggestedFinding, file: "src/a.ts", startLine: 3, line: 4, startSide: "LEFT", side: "RIGHT" }] }).findings).toHaveLength(1);
  });
});

describe("parseAndValidateReviewReport", () => {
  test("wraps a bare top-level array into a report", () => {
    const report = parseAndValidateReviewReport(JSON.stringify([suggestedFinding]));
    expect(report.findings.length).toBe(1);
  });

  test("parses a full report object embedded in prose", () => {
    const text = `Here you go:\n${JSON.stringify({ summary: "ok", findings: [executedFinding] })}`;
    const report = parseAndValidateReviewReport(text);
    expect(report.summary).toBe("ok");
  });
});

describe("hasCriticalFindings", () => {
  test("true when any finding is critical", () => {
    expect(hasCriticalFindings({ findings: [executedFinding, suggestedFinding] })).toBe(true);
  });

  test("false when no finding is critical", () => {
    expect(hasCriticalFindings({ findings: [suggestedFinding] })).toBe(false);
  });
});
