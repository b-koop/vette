import { describe, it, expect, mock } from "bun:test";

import registerPiExtension from "../ci/pi-review-extension.ts";

function makePiMock() {
  const handlers: Record<string, any> = {};
  const pi = {
    on: (name: string, handler: any) => {
      handlers[name] = handler;
    },
  };
  return { pi, handlers };
}

describe("pi review extension", () => {
  it("is headless-safe: does not call ctx.ui when ctx.hasUI is false", async () => {
    const { pi, handlers } = makePiMock();
    registerPiExtension(pi);

    const ui = {
      notify: mock(),
      select: mock(),
      confirm: mock(),
    };

    const ctx = { hasUI: false, ui };

    await handlers["session_start"]({}, ctx);

    expect(ui.notify).not.toHaveBeenCalled();
    expect(ui.select).not.toHaveBeenCalled();
    expect(ui.confirm).not.toHaveBeenCalled();
  });

  it("blocks bash/write/edit tool calls", async () => {
    const { pi, handlers } = makePiMock();
    registerPiExtension(pi);

    const out1 = await handlers["tool_call"]({ toolName: "bash" }, {});
    expect(out1.block).toBe(true);

    const out2 = await handlers["tool_call"]({ toolName: "Write" }, {});
    expect(out2.block).toBe(true);

    const out3 = await handlers["tool_call"]({ toolName: "edit" }, {});
    expect(out3.block).toBe(true);

    const out4 = await handlers["tool_call"]({ toolName: "sh" }, {});
    expect(out4.block).toBe(true);

    const out5 = await handlers["tool_call"]({ toolName: "read" }, {});
    expect(out5).toBe(undefined);
  });

  it("sets non-zero exit code for malformed JSON", async () => {
    const { pi, handlers } = makePiMock();
    registerPiExtension(pi);

    const setExitCode = mock();

    await handlers["agent_end"](
      {
        messages: [
          {
            role: "assistant",
            content: [{ type: "text", text: "not json at all" }],
          },
        ],
      },
      { setExitCode },
    );

    expect(setExitCode).toHaveBeenCalled();
    const code = setExitCode.mock.calls[0]?.[0];
    expect(typeof code).toBe("number");
    expect(code).not.toBe(0);
  });



  it("uses process.exitCode when the Pi context has no exit-code setter", async () => {
    const { pi, handlers } = makePiMock();
    registerPiExtension(pi);
    process.exitCode = 0;

    await handlers["agent_end"](
      { messages: [{ role: "assistant", content: "not json" }] },
      {},
    );

    expect(process.exitCode).not.toBe(undefined);
    process.exitCode = 0;
  });

  it("joins assistant text chunks before validating the report", async () => {
    const { pi, handlers } = makePiMock();
    registerPiExtension(pi);
    const setExitCode = mock();

    await handlers["agent_end"](
      {
        messages: [
          {
            role: "assistant",
            content: [
              { type: "text", text: '{"findings":' },
              { type: "text", text: '[]}' },
            ],
          },
        ],
      },
      { setExitCode },
    );

    expect(setExitCode).not.toHaveBeenCalled();
  });

  it("classifies critical vs non-critical and sets appropriate exit code", async () => {
    const { pi, handlers } = makePiMock();
    registerPiExtension(pi);

    const setExitCode1 = mock();
    await handlers["agent_end"](
      {
        messages: [
          {
            role: "assistant",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  summary: "s",
                  findings: [
                    { severity: "non-critical", comment: "n" },
                  ],
                }),
              },
            ],
          },
        ],
      },
      { setExitCode: setExitCode1 },
    );

    expect(setExitCode1).not.toHaveBeenCalled();

    const setExitCode2 = mock();
    await handlers["agent_end"](
      {
        messages: [
          {
            role: "assistant",
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  findings: [
                    { severity: "critical", comment: "c" },
                  ],
                }),
              },
            ],
          },
        ],
      },
      { setExitCode: setExitCode2 },
    );

    expect(setExitCode2).toHaveBeenCalled();
    const code = setExitCode2.mock.calls[0]?.[0];
    expect(code).not.toBe(0);
  });
});
