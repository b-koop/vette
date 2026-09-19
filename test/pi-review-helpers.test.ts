import { describe, it, expect } from "bun:test";

import {
  extractJsonText,
  parseAndValidatePiReviewReport,
  classifyCriticalFindings,
} from "../ci/pi-review-helpers.ts";

describe("pi review helpers", () => {
  it("extractJsonText finds JSON object inside surrounding text", () => {
    const txt = "Here is output:\n{" +
      "\"summary\":\"ok\",\"findings\":[{" +
      "\"severity\":\"critical\",\"comment\":\"bad\"}] } trailing";

    const extracted = extractJsonText(txt);
    expect(JSON.parse(extracted).summary).toBe("ok");
  });

  it("parseAndValidatePiReviewReport rejects malformed JSON as PiReviewMalformedOutputError", () => {
    const bad = "{\"summary\":\"oops\",\"findings\":[{\"severity\":\"critical\"\"comment\":\"x\"}]}";

    expect(() => parseAndValidatePiReviewReport(bad)).toThrow();
  });

  it("skips bracketed prose and parses a later valid report", () => {
    const report = parseAndValidatePiReviewReport("Review [draft] then {\"findings\":[]}");
    expect(report.findings).toEqual([]);
  });

  it("classifyCriticalFindings returns true for critical and false otherwise", () => {
    const report = parseAndValidatePiReviewReport(
      JSON.stringify({
        summary: "s",
        findings: [
          { severity: "non-critical", comment: "n" },
          { severity: "critical", comment: "c" },
        ],
      }),
    );

    expect(classifyCriticalFindings(report)).toBe(true);

    const report2 = parseAndValidatePiReviewReport(
      JSON.stringify({
        findings: [{ severity: "non-critical", comment: "n" }],
      }),
    );
    expect(classifyCriticalFindings(report2)).toBe(false);
  });
});
