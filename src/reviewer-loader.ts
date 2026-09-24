import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseReviewerDefinition, ReviewerDefinitionError, type ReviewerDefinition } from "./reviewer-schema.js";

export const DEFAULT_REVIEWERS_DIR = "reviewers";

/**
 * Loads and validates every `*.md` reviewer definition in `dir`, sorted by
 * filename for deterministic run order. Returns an empty list when `dir`
 * doesn't exist at all, so a repo with no reviewers directory behaves
 * exactly like the pre-lanes default review — but an existing directory
 * with a file that fails validation is still a hard error: a reviewer file
 * is a review-behavior contract, so a malformed one fails loudly instead of
 * being silently skipped.
 */
export function loadReviewers(dir: string): ReviewerDefinition[] {
  if (!existsSync(dir)) return [];

  const files = readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  const reviewers = files.map((file) => {
    const fullPath = join(dir, file);
    return parseReviewerDefinition(readFileSync(fullPath, "utf8"), fullPath);
  });

  const seenBy = new Map<string, string>();
  for (const r of reviewers) {
    const existing = seenBy.get(r.name);
    if (existing) {
      throw new ReviewerDefinitionError(`duplicate reviewer name "${r.name}" in ${existing} and ${r.sourcePath}`);
    }
    seenBy.set(r.name, r.sourcePath);
  }

  return reviewers;
}
