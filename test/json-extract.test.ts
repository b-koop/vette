import { describe, expect, test } from "bun:test";
import { extractJsonText, parseJsonFromAssistantText, ReviewOutputError } from "../src/json-extract.js";

describe("extractJsonText", () => {
  test("extracts a bare JSON object", () => {
    expect(extractJsonText('{"a":1}')).toBe('{"a":1}');
  });

  test("extracts JSON preceded by prose", () => {
    expect(extractJsonText('Here is the result:\n{"a":1}')).toBe('{"a":1}');
  });

  test("extracts a JSON array", () => {
    expect(extractJsonText("[1,2,3]")).toBe("[1,2,3]");
  });

  test("handles nested braces and strings with escaped quotes", () => {
    const text = '{"comment":"he said \\"hi\\"","nested":{"x":1}}';
    expect(extractJsonText(text)).toBe(text);
  });

  test("ignores braces inside string values when matching depth", () => {
    const text = '{"comment":"{not real}"}';
    expect(extractJsonText(text)).toBe(text);
  });

  test("throws NO_JSON_FOUND when there is no JSON", () => {
    expect(() => extractJsonText("just some text")).toThrow(ReviewOutputError);
    try {
      extractJsonText("just some text");
    } catch (err) {
      expect((err as ReviewOutputError).code).toBe("NO_JSON_FOUND");
    }
  });

  test("throws MALFORMED_OUTPUT when braces never close", () => {
    try {
      extractJsonText('{"a":1');
      throw new Error("expected to throw");
    } catch (err) {
      expect((err as ReviewOutputError).code).toBe("MALFORMED_OUTPUT");
    }
  });
});

describe("parseJsonFromAssistantText", () => {
  test("parses valid extracted JSON", () => {
    expect(parseJsonFromAssistantText('prose {"a":1} trailing')).toEqual({ a: 1 });
  });

  test("throws MALFORMED_OUTPUT for invalid JSON inside matched braces", () => {
    // Malformed JSON that still balances braces textually (trailing comma).
    try {
      parseJsonFromAssistantText('{"a":1,}');
      throw new Error("expected to throw");
    } catch (err) {
      expect((err as ReviewOutputError).code).toBe("MALFORMED_OUTPUT");
    }
  });
});
