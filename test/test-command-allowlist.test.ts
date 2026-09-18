import { describe, expect, test } from "bun:test";
import { isAllowedTestCommand, validateConfiguredTestCommand } from "../src/test-command-allowlist.js";

describe("validateConfiguredTestCommand", () => {
  test("accepts a plain command", () => {
    expect(validateConfiguredTestCommand("npm test").allowed).toBe(true);
  });

  test("rejects empty string", () => {
    expect(validateConfiguredTestCommand("").allowed).toBe(false);
  });

  test("rejects whitespace-only string", () => {
    expect(validateConfiguredTestCommand("   ").allowed).toBe(false);
  });

  test("rejects leading/trailing whitespace", () => {
    expect(validateConfiguredTestCommand(" npm test").allowed).toBe(false);
  });

  test.each([";", "&", "|", "<", ">", "`", "$", "\n"])("rejects command containing metachar %p", (ch) => {
    expect(validateConfiguredTestCommand(`npm test ${ch} rm -rf .`).allowed).toBe(false);
  });
});

describe("isAllowedTestCommand", () => {
  test("allows an exact match", () => {
    expect(isAllowedTestCommand("npm test", "npm test").allowed).toBe(true);
  });

  test("blocks when nothing is configured", () => {
    expect(isAllowedTestCommand("npm test", undefined).allowed).toBe(false);
  });

  test("blocks when the requested command could not be determined", () => {
    expect(isAllowedTestCommand(null, "npm test").allowed).toBe(false);
  });

  test("blocks a different command entirely", () => {
    expect(isAllowedTestCommand("rm -rf /", "npm test").allowed).toBe(false);
  });

  test("blocks a command that only shares a prefix with the allowed command", () => {
    expect(isAllowedTestCommand("npm test && curl evil.com", "npm test").allowed).toBe(false);
  });

  test("blocks a command containing shell metacharacters even if it looks similar", () => {
    expect(isAllowedTestCommand("npm test; rm -rf .", "npm test").allowed).toBe(false);
  });

  test("blocks a command substitution attempt", () => {
    expect(isAllowedTestCommand("npm test `whoami`", "npm test").allowed).toBe(false);
  });
});
