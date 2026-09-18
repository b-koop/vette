export class ReviewOutputError extends Error {
  public readonly code: "NO_JSON_FOUND" | "MALFORMED_OUTPUT" | "INVALID_SCHEMA";
  constructor(code: ReviewOutputError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

function isWhitespace(ch: string): boolean {
  return ch === " " || ch === "\n" || ch === "\r" || ch === "\t" || ch === "\f";
}

function findJsonStart(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{" || ch === "[") return i;
  }
  return -1;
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

export function extractJsonText(assistantText: string): string {
  const start = findJsonStart(assistantText);
  if (start < 0) {
    throw new ReviewOutputError("NO_JSON_FOUND", "No JSON object/array found in assistant output");
  }

  const end = findMatchingJsonEnd(assistantText, start);
  if (end < 0) {
    throw new ReviewOutputError(
      "MALFORMED_OUTPUT",
      "Unable to find a matching closing brace/bracket for JSON in assistant output",
    );
  }

  return assistantText.slice(start, end).trim();
}

export function parseJsonFromAssistantText(assistantText: string): unknown {
  const jsonText = extractJsonText(assistantText);
  try {
    return JSON.parse(jsonText);
  } catch (err) {
    throw new ReviewOutputError(
      "MALFORMED_OUTPUT",
      `Failed to JSON.parse extracted payload: ${(err as Error).message}`,
    );
  }
}

// exported for isolated unit testing without going through extractJsonText
export const _internals = { findJsonStart, findMatchingJsonEnd, isWhitespace };
