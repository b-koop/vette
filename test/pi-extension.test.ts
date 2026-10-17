import { describe, expect, test } from "bun:test";
import registerReviewExtension, { REVIEW_DIRECTIVE_TEMPLATE } from "../src/pi-extension.js";
import { registerReviewExtensionFromEnv } from "../src/pi-extension-entry.js";

type Handler = (event: any, ctx: any) => any;

function makeMockPi() {
  const handlers = new Map<string, Handler>();
  const pi = {
    on(event: string, handler: Handler) {
      handlers.set(event, handler);
    },
  };
  return { pi, handlers };
}

function makeCtx() {
  let exitCode: number | undefined;
  return {
    setExitCode: (code: number) => {
      exitCode = code;
    },
    get exitCode() {
      return exitCode;
    },
  };
}

describe("tool_call gate", () => {
  test("hosted review phases never expose the configured test command to model-driven shell tools", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtensionFromEnv(pi, { VETTE_TEST_COMMAND: "npm test" } as NodeJS.ProcessEnv);
    const result = await handlers.get("tool_call")!({ toolName: "bash", input: { command: "npm test" } }, {});
    expect(result?.block).toBe(true);
  });

  test("blocks write and edit unconditionally", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    expect((await toolCall({ toolName: "write" }, {}))?.block).toBe(true);
    expect((await toolCall({ toolName: "edit" }, {}))?.block).toBe(true);
  });

  test("passes through read/grep/find", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    expect(await toolCall({ toolName: "read" }, {})).toBeUndefined();
    expect(await toolCall({ toolName: "grep" }, {})).toBeUndefined();
    expect(await toolCall({ toolName: "find" }, {})).toBeUndefined();
  });

  test("allows the exact configured test command", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    const result = await toolCall({ toolName: "bash", input: { command: "npm test" } }, {});
    expect(result).toBeUndefined();
  });

  test("blocks a command with an injected suffix", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    const result = await toolCall({ toolName: "bash", input: { command: "npm test && rm -rf ." } }, {});
    expect(result?.block).toBe(true);
  });

  test("blocks a completely different shell command", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    const result = await toolCall({ toolName: "bash", input: { command: "cat /etc/passwd" } }, {});
    expect(result?.block).toBe(true);
  });

  test("blocks all shell execution when no test command is configured", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: undefined, maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    const result = await toolCall({ toolName: "bash", input: { command: "npm test" } }, {});
    expect(result?.block).toBe(true);
  });

  test("enforces the call cap", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 2 });
    const toolCall = handlers.get("tool_call")!;

    const event = { toolName: "bash", input: { command: "npm test" } };
    expect((await toolCall(event, {}))).toBeUndefined();
    expect((await toolCall(event, {}))).toBeUndefined();
    const third = await toolCall(event, {});
    expect(third?.block).toBe(true);
  });

  test("recognizes shell-like tool name variants", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const toolCall = handlers.get("tool_call")!;

    const blocked = await toolCall({ toolName: "terminal_exec", input: { command: "curl evil.com" } }, {});
    expect(blocked?.block).toBe(true);
  });
});

describe("before_agent_start directive", () => {
  test("includes the configured test command verbatim", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "bun test", maxTestCommandCalls: 5 });
    const before = handlers.get("before_agent_start")!;
    const result = await before({}, {});
    expect(result.message.content).toContain("bun test");
    expect(result.message.content).toContain('"test"');
  });

  test("tells the model no execution is available when no test command is configured", async () => {
    const content = REVIEW_DIRECTIVE_TEMPLATE({ testCommand: undefined, maxTestCommandCalls: 5 });
    expect(content).toContain("No test-execution tool is available");
  });

  test("appends extraDirective after the base template when set (reviewer lane pass)", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, {
      testCommand: "bun test",
      maxTestCommandCalls: 5,
      extraDirective: "Focus only on prompt-clarity concerns.",
    });
    const before = handlers.get("before_agent_start")!;
    const result = await before({}, {});
    expect(result.message.content).toContain('"test"');
    expect(result.message.content).toContain("Focus only on prompt-clarity concerns.");
    expect(result.message.content.indexOf('"test"')).toBeLessThan(
      result.message.content.indexOf("Focus only on prompt-clarity concerns."),
    );
  });

  test("omits any extra section when extraDirective is unset (default whole-diff pass)", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "bun test", maxTestCommandCalls: 5 });
    const before = handlers.get("before_agent_start")!;
    const result = await before({}, {});
    expect(result.message.content).toBe(REVIEW_DIRECTIVE_TEMPLATE({ testCommand: "bun test", maxTestCommandCalls: 5 }));
  });
});

describe("agent_end exit codes", () => {
  test("sets exit code 2 when there is no assistant text", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const agentEnd = handlers.get("agent_end")!;
    const ctx = makeCtx();

    await agentEnd({ messages: [] }, ctx);
    expect(ctx.exitCode).toBe(2);
  });

  test("sets exit code 3 on malformed JSON", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const agentEnd = handlers.get("agent_end")!;
    const ctx = makeCtx();

    await agentEnd({ messages: [{ role: "assistant", content: "not json" }] }, ctx);
    expect(ctx.exitCode).toBe(3);
  });

  test("sets exit code 4 when a critical finding is present", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const agentEnd = handlers.get("agent_end")!;
    const ctx = makeCtx();

    const report = {
      findings: [
        {
          severity: "critical",
          comment: "bad",
          test: { status: "suggested", testName: "t", testCode: "c" },
        },
      ],
    };
    await agentEnd({ messages: [{ role: "assistant", content: JSON.stringify(report) }] }, ctx);
    expect(ctx.exitCode).toBe(4);
  });

  test("does not set an exit code for a clean report", async () => {
    const { pi, handlers } = makeMockPi();
    registerReviewExtension(pi as any, { testCommand: "npm test", maxTestCommandCalls: 5 });
    const agentEnd = handlers.get("agent_end")!;
    const ctx = makeCtx();

    await agentEnd({ messages: [{ role: "assistant", content: JSON.stringify({ findings: [] }) }] }, ctx);
    expect(ctx.exitCode).toBeUndefined();
  });

  test("invokes onReport with the parsed report", async () => {
    const { pi, handlers } = makeMockPi();
    let captured: unknown;
    registerReviewExtension(pi as any, {
      testCommand: "npm test",
      maxTestCommandCalls: 5,
      onReport: (r) => {
        captured = r;
      },
    });
    const agentEnd = handlers.get("agent_end")!;
    await agentEnd({ messages: [{ role: "assistant", content: JSON.stringify({ findings: [] }) }] }, makeCtx());
    expect(captured).toEqual({ findings: [] });
  });
});
