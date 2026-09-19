import { describe, expect, test } from "bun:test";
import { globToRegExp, matchesGlob, detectLang, reviewerMatchesFile, type FileContext } from "../src/file-matcher.js";

describe("globToRegExp / matchesGlob", () => {
  test("matches a simple extension glob", () => {
    expect(matchesGlob("src/foo.java", ["**/*.java"])).toBe(true);
    expect(matchesGlob("src/foo.ts", ["**/*.java"])).toBe(false);
  });

  test("** matches across directory depth, including zero directories", () => {
    expect(matchesGlob("SKILL.md", ["**/SKILL.md"])).toBe(true);
    expect(matchesGlob("skills/foo/SKILL.md", ["**/SKILL.md"])).toBe(true);
  });

  test("single * does not cross a path separator", () => {
    expect(matchesGlob("reviewers/prompt-clarity.md", ["reviewers/*.md"])).toBe(true);
    expect(matchesGlob("reviewers/nested/prompt-clarity.md", ["reviewers/*.md"])).toBe(false);
  });

  test("escapes regex metacharacters in literal glob segments", () => {
    const re = globToRegExp("src/a+b.ts");
    expect(re.test("src/a+b.ts")).toBe(true);
    expect(re.test("src/aXb.ts")).toBe(false);
  });
});

describe("detectLang", () => {
  test("maps known extensions to a language", () => {
    expect(detectLang("Foo.java")).toBe("java");
    expect(detectLang("src/x.tsx")).toBe("typescript");
  });

  test("returns undefined for an unknown or missing extension", () => {
    expect(detectLang("Dockerfile")).toBeUndefined();
    expect(detectLang("src/x.unknownext")).toBeUndefined();
  });
});

describe("reviewerMatchesFile", () => {
  const file = (overrides: Partial<FileContext> = {}): FileContext => ({
    path: "src/Foo.java",
    status: "modified",
    diffText: "+  @Test\n+  void bar() {}",
    ...overrides,
  });

  test("matches when every declared category is satisfied (AND across categories)", () => {
    expect(reviewerMatchesFile({ glob: ["**/*.java"], lang: ["java"] }, file())).toBe(true);
  });

  test("fails when any declared category doesn't match", () => {
    expect(reviewerMatchesFile({ glob: ["**/*.java"], lang: ["python"] }, file())).toBe(false);
  });

  test("undeclared categories are not constraints", () => {
    expect(reviewerMatchesFile({ glob: ["**/*.java"] }, file({ status: "deleted" }))).toBe(true);
  });

  test("contains matches against the file's diff text (OR within the list)", () => {
    expect(reviewerMatchesFile({ contains: ["@Test", "@ParameterizedTest"] }, file())).toBe(true);
    expect(reviewerMatchesFile({ contains: ["@ParameterizedTest"] }, file())).toBe(false);
  });

  test("diffStatus restricts by change kind", () => {
    expect(reviewerMatchesFile({ diffStatus: ["added"] }, file({ status: "modified" }))).toBe(false);
    expect(reviewerMatchesFile({ diffStatus: ["added", "modified"] }, file({ status: "modified" }))).toBe(true);
  });
});
