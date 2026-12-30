import { describe, expect, test } from "bun:test";
import { parseReviewerDefinition, ReviewerDefinitionError } from "../src/reviewer-schema.js";

function definition(frontmatter: string, body = "Body text."): string {
  return `---\n${frontmatter}\n---\n\n${body}\n`;
}

describe("parseReviewerDefinition", () => {
  test("accepts a well-formed reviewer with a glob filter", () => {
    const source = definition('name: prompt-clarity\ndescription: Checks prompt files.\nwhen:\n  glob:\n    - "**/*.prompt.md"');
    const reviewer = parseReviewerDefinition(source, "reviewers/prompt-clarity.md");
    expect(reviewer.name).toBe("prompt-clarity");
    expect(reviewer.when.glob).toEqual(["**/*.prompt.md"]);
    expect(reviewer.body).toBe("Body text.");
  });

  test("lowercases when.lang values", () => {
    const source = definition('name: java-tests\ndescription: d\nwhen:\n  lang:\n    - Java');
    const reviewer = parseReviewerDefinition(source, "x.md");
    expect(reviewer.when.lang).toEqual(["java"]);
  });

  test("rejects an unmapped language in when.lang", () => {
    const source = definition('name: kotlin-tests\ndescription: d\nwhen:\n  lang:\n    - Kotlin');
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
  });

  test("rejects a misspelled language in when.lang", () => {
    const source = definition('name: typescript-tests\ndescription: d\nwhen:\n  lang:\n    - Typescrpt');
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(
      /allowed: java, typescript, javascript, python, ruby, go, rust, markdown, yaml/,
    );
  });

  test("rejects a name that isn't lowercase-kebab-case", () => {
    const source = definition('name: Prompt_Clarity\ndescription: d\nwhen:\n  glob:\n    - "**/*.md"');
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
  });

  test("rejects a missing description", () => {
    const source = ["---", 'name: x', "when:", "  glob:", '    - "**/*.md"', "---", "", "body"].join("\n");
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
  });

  test("rejects a when block with no filters", () => {
    const source = ["---", "name: x", "description: d", "when:", "  unused: true", "---", "", "body"].join("\n");
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
  });

  test("rejects an invalid diffStatus value", () => {
    const source = definition('name: x\ndescription: d\nwhen:\n  diffStatus:\n    - "created"');
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
  });

  test("accepts all allowed diffStatus values", () => {
    const source = definition(
      'name: x\ndescription: d\nwhen:\n  diffStatus:\n    - added\n    - modified\n    - deleted\n    - renamed',
    );
    const reviewer = parseReviewerDefinition(source, "x.md");
    expect(reviewer.when.diffStatus).toEqual(["added", "modified", "deleted", "renamed"]);
  });

  test("rejects an empty body", () => {
    const source = ["---", "name: x", "description: d", "when:", "  glob:", '    - "**/*.md"', "---", ""].join("\n");
    expect(() => parseReviewerDefinition(source, "x.md")).toThrow(ReviewerDefinitionError);
  });
});
