Pi Coding Agent: Pipeline & CI/CD Extension StandardsBuilding an in-pipeline review agent with Pi requires shifting from the default interactive TUI (Terminal UI) to a headless, programmatic workflow. This document outlines the CLI functionality, extension standards, and best practices for creating a robust automated review agent.1. CLI Execution Modes for PipelinesPi provides three non-interactive execution modes suitable for CI/CD pipelines. For a review agent, you will typically use Print Mode or JSON Mode.Print Mode (-p or --print)Executes a one-shot prompt, prints the final assistant response to stdout, and exits.Input Piping: Pi automatically merges piped stdin into the initial prompt. This is perfect for feeding git diff outputs directly to the agent.Example:git diff origin/main | pi -p "Review this diff for security flaws."
JSON Event Stream Mode (--mode json)Outputs all session events as newline-delimited JSON (JSONL) to stdout. This is ideal if your pipeline needs to programmatically parse tool executions, token usage, or stream steps.Example:pi --mode json "Review src/" | jq 'select(.type == "tool_execution_end")'
RPC Mode (--mode rpc)Maintains an active JSONL protocol over stdin/stdout. Best for long-running daemon agents or complex orchestrators rather than simple CI/CD steps.2. Essential CLI Flags for CI/CDWhen running in a pipeline, you must ensure the agent doesn't hang waiting for user input, doesn't pollute the file system with ephemeral data, and adheres to security boundaries.Flag / OptionDescription for Pipeline Usage-e, --extension <path>Loads your custom extension (e.g., -e ./scripts/pi-reviewer.ts). Repeatable.--no-sessionCrucial for CI. Runs in ephemeral mode so Pi doesn't clutter ~/.pi/agent/sessions/ with automated pipeline runs.-a, --approveCrucial for CI. Non-interactive modes don't show the trust prompt. This flag automatically approves project-local files/extensions for the run.--tools <list>Restrict the agent's capabilities. For a read-only review agent, use --tools read,grep,find to disable bash and write.-nc, --no-context-filesIgnores local AGENTS.md or CLAUDE.md if you want the pipeline agent to strictly follow the CI prompt.--system-prompt <text>Overrides the default system prompt, allowing you to inject strict JSON-output instructions.3. Extension Standards for Headless EnvironmentsWhen writing your TypeScript extension for the pipeline review agent, you must adhere to several rules to prevent crashes or hangs in non-interactive modes.A. Guarding UI Interactions (ctx.hasUI)Your extension must not attempt to invoke interactive dialogs (like select, confirm, or editor) if the UI is unavailable. In print/json modes, these will return undefined or false, potentially breaking your logic.import type { ExtensionAPI } from "@mariozechner/pi-coding-agent"; // or @oh-my-pi/...

export default function (pi: ExtensionAPI) {
    pi.on("session_start", async (_event, ctx) => {
        // Safe logging: notify works in TUI, but is safely ignored in headless mode
        ctx.ui.notify("Pipeline Reviewer Initialized", "info");
        
        if (!ctx.hasUI) {
            // We are running in CI/CD! 
            // Avoid calling ctx.ui.confirm() or ctx.ui.select()
        }
    });
}
B. Enforcing Structured OutputFor a pipeline to act on the agent's review (e.g., posting inline PR comments), the agent must output structured data (like JSON). You can enforce this using the before_agent_start hook to silently inject strict formatting rules into the context.export default function (pi: ExtensionAPI) {
    pi.on("before_agent_start", async (_event, ctx) => {
        // Inject a hidden instruction right before the LLM generates its response
        return {
            message: {
                customType: "pipeline_directive",
                content: "You are an automated CI reviewer. You MUST output ONLY valid JSON in the format [{ 'file': string, 'line': number, 'comment': string }]. Do not include markdown formatting or conversational text.",
                display: "Pipeline constraints injected.",
                details: null
            }
        };
    });
}
C. Intercepting and Evaluating ResultsYou can use the agent_end hook to evaluate the final output. If the agent detects critical security flaws, you might want your extension to force a non-zero exit code so the CI/CD pipeline fails.export default function (pi: ExtensionAPI) {
    pi.on("agent_end", async (event, ctx) => {
        const lastMessage = event.messages[event.messages.length - 1];
        if (lastMessage.role === "assistant") {
            const content = lastMessage.content.find(c => c.type === "text")?.text;
            
            if (content && content.includes("CRITICAL_VULNERABILITY")) {
                console.error("Pipeline Review Agent found critical issues!");
                process.exit(1); // Fail the CI/CD pipeline
            }
        }
    });
}
D. Securing the Agent (Principle of Least Agency)Review agents typically do not need to execute arbitrary shell commands or modify files.You can aggressively strip tools within the extension:export default function (pi: ExtensionAPI) {
    pi.on("tool_call", async (event, _ctx) => {
        // Hard-block destructive tools in the pipeline
        if (["bash", "write", "edit"].includes(event.toolName)) {
            return { 
                block: true, 
                reason: "Pipeline Review Agents are strictly read-only." 
            };
        }
    });
}
4. Putting It Together: CI/CD Workflow ExampleHere is how you wire your extension into a standard GitHub Actions workflow or a bash script.

### CI contract for this repo's Pi headless review agent
When used by `ci/run-pi-review.sh`, the agent is enforced to output **JSON only** with this shape:

- Top-level object:
  - `summary?: string`
  - `findings: Array<{ severity: "critical" | "non-critical"; comment: string; file?: string; line?: number }>`

(For convenience, the agent may also output a top-level JSON array of findings; it is normalized by the helper.)

Exit code behavior enforced by `ci/pi-review-extension.ts`:
- `0` when there are no critical findings
- `4` when critical findings exist
- non-zero when output is malformed or fails schema validation

The Shell Invocation#!/bin/bash

# 1. Get the diff of the current PR
PR_DIFF=$(git diff origin/main)

# 2. Pipe the diff into Pi, running in print mode, with the custom extension
REVIEW_JSON=$(echo "$PR_DIFF" | pi -p "Perform a code review on this diff." \
    -e ./ci/pi-review-extension.ts \
    --tools read,grep \
    --no-session \
    --approve \
    --model anthropic/claude-3-5-sonnet-latest)

# 3. Handle the resulting JSON output
echo "Review complete. Results:"
echo "$REVIEW_JSON" | jq .
Essential Environment VariablesEnsure your pipeline exposes the necessary credentials:ANTHROPIC_API_KEY, OPENAI_API_KEY, etc. (depending on the model).PI_TELEMETRY=0 (optional, to reduce noise in CI logs).PI_OFFLINE=1 (optional, to prevent Pi from checking npm for updates on every CI run).