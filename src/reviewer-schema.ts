import { parseFrontmatter, FrontmatterError } from "./frontmatter.js";
import { ALLOWED_DIFF_STATUSES, isSupportedLanguage, SUPPORTED_LANGUAGES, type DiffStatus, type ReviewerWhen } from "./file-matcher.js";

export type ReviewerDefinition = {
  name: string;
  description: string;
  when: ReviewerWhen;
  body: string;
  sourcePath: string;
};

export class ReviewerDefinitionError extends Error {}

const NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function isNonEmptyString(x: unknown): x is string {
  return typeof x === "string" && x.trim().length > 0;
}

function isStringArray(x: unknown): x is string[] {
  return Array.isArray(x) && x.length > 0 && x.every(isNonEmptyString);
}

/**
 * Validates one reviewer definition's shape. This is intentionally
 * fail-closed, matching the project's stance on the primary review
 * contract (see review-schema.ts / README "malformed output is a hard
 * error"): a reviewer file that ships an unmatchable or malformed `when`
 * is a broken review-behavior contract, not something to silently skip.
 */
export function parseReviewerDefinition(source: string, sourcePath: string): ReviewerDefinition {
  let parsed: { data: Record<string, unknown>; body: string };
  try {
    parsed = parseFrontmatter(source);
  } catch (err) {
    const reason = err instanceof FrontmatterError ? err.message : String(err);
    throw new ReviewerDefinitionError(`${sourcePath}: invalid frontmatter (${reason})`);
  }

  const { data, body } = parsed;

  if (!isNonEmptyString(data.name) || !NAME_PATTERN.test((data.name as string).trim())) {
    throw new ReviewerDefinitionError(`${sourcePath}: "name" must be a non-empty lowercase-kebab-case string`);
  }
  if (!isNonEmptyString(data.description)) {
    throw new ReviewerDefinitionError(`${sourcePath}: "description" must be a non-empty string`);
  }
  if (!data.when || typeof data.when !== "object" || Array.isArray(data.when)) {
    throw new ReviewerDefinitionError(`${sourcePath}: "when" must be a mapping with at least one filter`);
  }

  const rawWhen = data.when as Record<string, unknown>;
  const when: ReviewerWhen = {};

  if ("glob" in rawWhen) {
    if (!isStringArray(rawWhen.glob)) {
      throw new ReviewerDefinitionError(`${sourcePath}: "when.glob" must be a non-empty list of strings`);
    }
    when.glob = rawWhen.glob;
  }

  if ("lang" in rawWhen) {
    if (!isStringArray(rawWhen.lang)) {
      throw new ReviewerDefinitionError(`${sourcePath}: "when.lang" must be a non-empty list of strings`);
    }
    const normalized = rawWhen.lang.map((l) => l.toLowerCase());
    const invalid = normalized.filter((l) => !isSupportedLanguage(l));
    if (invalid.length > 0) {
      throw new ReviewerDefinitionError(
        `${sourcePath}: "when.lang" contains invalid value(s): ${invalid.join(", ")} (allowed: ${SUPPORTED_LANGUAGES.join(", ")})`,
      );
    }
    when.lang = normalized;
  }

  if ("contains" in rawWhen) {
    if (!isStringArray(rawWhen.contains)) {
      throw new ReviewerDefinitionError(`${sourcePath}: "when.contains" must be a non-empty list of strings`);
    }
    when.contains = rawWhen.contains;
  }

  if ("diffStatus" in rawWhen) {
    if (!isStringArray(rawWhen.diffStatus)) {
      throw new ReviewerDefinitionError(`${sourcePath}: "when.diffStatus" must be a non-empty list of strings`);
    }
    const invalid = rawWhen.diffStatus.filter((s) => !(ALLOWED_DIFF_STATUSES as string[]).includes(s));
    if (invalid.length > 0) {
      throw new ReviewerDefinitionError(
        `${sourcePath}: "when.diffStatus" contains invalid value(s): ${invalid.join(", ")} (allowed: ${ALLOWED_DIFF_STATUSES.join(", ")})`,
      );
    }
    when.diffStatus = rawWhen.diffStatus as DiffStatus[];
  }

  if (Object.keys(when).length === 0) {
    throw new ReviewerDefinitionError(
      `${sourcePath}: "when" must declare at least one of glob, lang, contains, diffStatus`,
    );
  }

  if (!isNonEmptyString(body)) {
    throw new ReviewerDefinitionError(`${sourcePath}: reviewer body must not be empty`);
  }

  return {
    name: (data.name as string).trim(),
    description: (data.description as string).trim(),
    when,
    body: body.trim(),
    sourcePath,
  };
}
