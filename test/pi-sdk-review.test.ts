import { describe, expect, test } from "bun:test";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText } from "@earendil-works/pi-ai";
import { MemoryStorage } from "@earendil-works/pi-durable";
import type { Config } from "../src/config.js";
import { runPiSdkReview } from "../src/pi-sdk-review.js";

const config: Config = {
  provider: "vette-test",
  model: "test-model",
  apiKey: undefined,
  thinking: "off",
  testCommand: "bun test",
  testAdapter: undefined,
  failOn: "critical",
  postSeverities: new Set(["critical", "non-critical"]),
  githubToken: undefined,
};

describe("runPiSdkReview", () => {
  test("returns the configured review model's finding report", async () => {
    const provider = fauxProvider({
      provider: "vette-test",
      models: [{ id: "test-model", reasoning: false }],
    });
    provider.setResponses([fauxAssistantMessage([fauxText('{"findings":[]}')])]);
    const models = createModels();
    models.setProvider(provider.provider);

    const output = await runPiSdkReview({
      runKey: "owner/repo:12:base:head",
      stage: "discover",
      systemPrompt: "Return JSON only.",
      userPrompt: "Review this diff.",
    }, config, { models, storage: new MemoryStorage() });

    expect(output).toBe('{"findings":[]}');
    expect(provider.state.callCount).toBe(1);
  });
  test("reports stage, configured model, provider detail, and redacts the API key on model errors", async () => {
    const provider = fauxProvider({
      provider: "vette-test",
      models: [{ id: "test-model", reasoning: false }],
    });
    const secret = "sk-test-secret-value-0123456789";
    provider.setResponses([fauxAssistantMessage([], {
      stopReason: "error",
      errorMessage: `HTTP 401 invalid credential ${secret}`,
    })]);
    const models = createModels();
    models.setProvider(provider.provider);

    let failure: unknown;
    try {
      await runPiSdkReview({
        runKey: "owner/repo:12:base:head",
        stage: "discover",
        systemPrompt: "Return JSON only.",
        userPrompt: "Review this diff.",
      }, { ...config, apiKey: secret }, { models, storage: new MemoryStorage() });
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) throw new Error("Expected model failure");
    expect(failure.message).toContain("stage=discover");
    expect(failure.message).toContain("provider=vette-test");
    expect(failure.message).toContain("model=test-model");
    expect(failure.message).toContain("HTTP 401 invalid credential");
    expect(failure.message).not.toContain(secret);
    expect(failure.message).toContain("[REDACTED]");
  });
});
