import { describe, expect, test } from "bun:test";
import { parseFrontmatter, FrontmatterError } from "../src/frontmatter.js";

describe("parseFrontmatter", () => {
  test("parses scalars, a nested map, and lists of strings", () => {
    const source = [
      "---",
      "name: prompt-clarity",
      "description: Reviews prompt files for clarity.",
      "when:",
      "  glob:",
      '    - "**/*.prompt.md"',
      "    - reviewers/*.md",
      "  lang:",
      "    - Java",
      "---",
      "",
      "Body text here.",
      "Second line.",
    ].join("\n");

    const { data, body } = parseFrontmatter(source);
    expect(data.name).toBe("prompt-clarity");
    expect(data.description).toBe("Reviews prompt files for clarity.");
    expect(data.when).toEqual({ glob: ["**/*.prompt.md", "reviewers/*.md"], lang: ["Java"] });
    expect(body).toBe("Body text here.\nSecond line.");
  });

  test("throws when the file doesn't start with a frontmatter block", () => {
    expect(() => parseFrontmatter("no frontmatter here")).toThrow(FrontmatterError);
  });

  test("throws when the frontmatter block is never closed", () => {
    expect(() => parseFrontmatter("---\nname: x\n")).toThrow(FrontmatterError);
  });

  test("throws on a list item outside of any list", () => {
    const source = ["---", "- orphaned item", "---", "body"].join("\n");
    expect(() => parseFrontmatter(source)).toThrow(FrontmatterError);
  });

  test("throws on an unparsable line", () => {
    const source = ["---", "not a valid line at all !!", "---", "body"].join("\n");
    expect(() => parseFrontmatter(source)).toThrow(FrontmatterError);
  });

  test("ignores blank lines and comments inside the frontmatter", () => {
    const source = ["---", "# a comment", "name: x", "", "description: y", "---", "body"].join("\n");
    const { data } = parseFrontmatter(source);
    expect(data.name).toBe("x");
    expect(data.description).toBe("y");
  });
});
