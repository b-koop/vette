import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadReviewers } from "../src/reviewer-loader.js";
import { ReviewerDefinitionError } from "../src/reviewer-schema.js";

function reviewerFile(dir: string, name: string, contents: string): void {
  writeFileSync(join(dir, name), contents);
}

const VALID_REVIEWER = ["---", "name: a", "description: d", "when:", "  glob:", '    - "**/*.md"', "---", "", "body"].join(
  "\n",
);

describe("loadReviewers", () => {
  test("returns an empty list when the directory doesn't exist", () => {
    expect(loadReviewers(join(tmpdir(), "does-not-exist-vette-reviewers"))).toEqual([]);
  });

  test("loads and sorts .md files by filename, ignoring non-.md files", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-reviewers-"));
    reviewerFile(dir, "b.md", VALID_REVIEWER.replace("name: a", "name: b"));
    reviewerFile(dir, "a.md", VALID_REVIEWER);
    reviewerFile(dir, "README.txt", "not a reviewer");

    const reviewers = loadReviewers(dir);
    expect(reviewers.map((r) => r.name)).toEqual(["a", "b"]);
  });

  test("throws when two files declare the same reviewer name", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-reviewers-dup-"));
    reviewerFile(dir, "a.md", VALID_REVIEWER);
    reviewerFile(dir, "b.md", VALID_REVIEWER);
    expect(() => loadReviewers(dir)).toThrow(ReviewerDefinitionError);
  });

  test("throws when a reviewer file fails validation", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-reviewers-bad-"));
    reviewerFile(dir, "a.md", "not frontmatter at all");
    expect(() => loadReviewers(dir)).toThrow(ReviewerDefinitionError);
  });

  test("descends only one level: subdirectories are not walked", () => {
    const dir = mkdtempSync(join(tmpdir(), "vette-reviewers-nested-"));
    mkdirSync(join(dir, "nested"));
    reviewerFile(join(dir, "nested"), "a.md", VALID_REVIEWER);
    expect(loadReviewers(dir)).toEqual([]);
  });
});
