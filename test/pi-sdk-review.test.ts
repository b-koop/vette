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
});
