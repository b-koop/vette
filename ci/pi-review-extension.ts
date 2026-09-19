import type { PiReviewReport } from "./pi-review-helpers.ts";
import {
  classifyCriticalFindings,
  parseAndValidatePiReviewReport,
} from "./pi-review-helpers.ts";

// Note: pi-coding-agent types are not imported to keep this extension dependency-free.

const blockedToolNames = new Set(["bash", "sh", "write", "edit"]);

function normalizeToolName(name: unknown): string {
  return typeof name === "string" ? name.toLowerCase().trim() : "";
}

function setExitCode(ctx: any, code: number) {
  try {
    if (ctx && typeof ctx.setExitCode === "function") {
      ctx.setExitCode(code);
      return;
    }
  } catch {
    // ignore, fallback below
  }

  // eslint-disable-next-line no-process-exit
  if (typeof process !== "undefined") {
    (process as any).exitCode = code;
  }
}

function getLastAssistantText(event: any): string | null {
  const messages: any[] = Array.isArray(event?.messages) ? event.messages : [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m && m.role === "assistant") {
      const content = m.content;
      if (typeof content === "string") return content;
      if (Array.isArray(content)) {
        // pi may represent content as a list of typed chunks
        const text = content
          .filter((c: any) => c && c.type === "text" && typeof c.text === "string")
          .map((c: any) => c.text)
          .join("");
        if (text) return text;
      }
    }
  }
  return null;
}

export default function registerPiExtension(pi: any) {
  pi.on("session_start", async (_event: any, ctx: any) => {
    // Headless-safe: do not call ctx.ui.* when ctx.hasUI is false.
    if (ctx?.hasUI && ctx?.ui?.notify) {
      ctx.ui.notify("Pipeline Reviewer Initialized", "info");
    }
  });

  pi.on("before_agent_start", async (_event: any, _ctx: any) => {
    // Inject hard constraint: JSON-only.
    return {
      message: {
        customType: "pipeline_directive",
        content:
          "You are an automated CI reviewer. You MUST output ONLY valid JSON.\n" +
          "Schema: { \"summary\"?: string, \"findings\": [ { \"severity\": \"critical\"|\"non-critical\", \"comment\": string, \"file\"?: string, \"line\"?: number } ] }\n" +
          "Do not wrap in markdown. Do not include any other text.",
        display: "Enforce JSON-only output",
        details: null,
      },
    };
  });

  pi.on("tool_call", async (event: any, _ctx: any) => {
    const rawToolName = event?.toolName;
    const toolName = normalizeToolName(rawToolName);

    // Block bash/write/edit and shell/exec/terminal-like tool names.
    const looksLikeShell = toolName.includes("shell");
    const looksLikeExec = toolName.includes("exec");
    const looksLikeTerminal = toolName.includes("terminal");
    const looksLikeSpawn = toolName.includes("spawn");

    if (
      toolName &&
      (blockedToolNames.has(toolName) || looksLikeShell || looksLikeExec || looksLikeTerminal || looksLikeSpawn)
    ) {
      return {
        block: true,
        reason: "Pipeline review agent is strictly read-only (no shell/exec/write/edit).",
      };
    }

    return undefined;
  });

  pi.on("agent_end", async (event: any, ctx: any) => {
    const text = getLastAssistantText(event);
    if (!text || typeof text !== "string") {
      setExitCode(ctx, 2);
      return;
    }

    let report: PiReviewReport;
    try {
      report = parseAndValidatePiReviewReport(text);
    } catch (err) {
      setExitCode(ctx, 3);
      return;
    }

    if (classifyCriticalFindings(report)) {
      setExitCode(ctx, 4);
    }
  });
}
