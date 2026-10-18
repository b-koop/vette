import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import type { Credential, CredentialStore } from "@earendil-works/pi-ai";
import type { MutableModels } from "@earendil-works/pi-ai/models";
import { AssistantEntry, createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import type { Config } from "./config.js";

const context = BACKGROUND_CONTEXT;

export type PiSdkReviewRequest = {
  runKey: string;
  stage: string;
  systemPrompt: string;
  userPrompt: string;
};

export type PiSdkReviewDependencies = {
  models?: MutableModels;
  storage?: Parameters<typeof Harness.open>[0];
};

function resolveModel(config: Config): { provider: string; modelId: string } {
  if (config.provider) {
    return {
      provider: config.provider,
      modelId: config.model.startsWith(`${config.provider}/`)
        ? config.model.slice(config.provider.length + 1)
        : config.model,
    };
  }

  const separator = config.model.indexOf("/");
  if (separator <= 0 || separator === config.model.length - 1) {
    throw new Error("Model must be provider/model when provider is not specified");
  }
  return { provider: config.model.slice(0, separator), modelId: config.model.slice(separator + 1) };
}

function credentialStore(providerId: string, apiKey: string): CredentialStore {
  let current: Credential = { type: "api_key", key: apiKey };
  return {
    async read(id) {
      return id === providerId ? current : undefined;
    },
    async list() {
      return [{ providerId, type: "api_key" }];
    },
    async modify(id, update) {
      if (id !== providerId) return undefined;
      const next = await update(current);
      if (next) current = next;
      return current;
    },
    async delete(id) {
      if (id === providerId) current = { type: "api_key" };
    },
  };
}

function makeModels(config: Config, provider: string): MutableModels {
  return builtinModels({
    ...(config.apiKey ? { credentials: credentialStore(provider, config.apiKey) } : {}),
  });
}

function responseText(model: unknown): string {
  if (!model || typeof model !== "object" || !("content" in model) || !Array.isArray(model.content)) {
    throw new Error("Pi SDK returned an assistant response without content");
  }
  return model.content
    .filter((block: unknown): block is { type: "text"; text: string } =>
      Boolean(block && typeof block === "object" && "type" in block && block.type === "text" && "text" in block && typeof block.text === "string"),
    )
    .map((block) => block.text)
    .join("\n");
}

/** Run one isolated review stage with a durable Pi conversation, without invoking the `pi` CLI. */
export async function runPiSdkReview(
  request: PiSdkReviewRequest,
  config: Config,
  dependencies: PiSdkReviewDependencies = {},
): Promise<string> {
  const { provider, modelId } = resolveModel(config);
  const models = dependencies.models ?? makeModels(config, provider);
  const model = models.getModel(provider, modelId);
  if (!model) throw new Error(`Model ${provider}/${modelId} is not available in the Pi SDK catalog`);

  const requestKey = createHash("sha256")
    .update(JSON.stringify([request.runKey, request.stage, provider, modelId, request.systemPrompt, request.userPrompt, config.thinking]))
    .digest("hex");
  const storageRoot = process.env.VETTE_DURABLE_DIR || path.join(tmpdir(), "vette-durable");
  const storage = dependencies.storage ?? await openNodeJsonlStorage(
    path.join(storageRoot, "agents", requestKey),
    context,
    { fsync: true },
  );
  const harness = await Harness.open(storage, { models, registry: createRegistry() }, context);

  try {
    const root = await harness.root(context, {
      agent: {
        model: { provider, modelId },
        thinkingLevel: config.thinking ?? "off",
        extensions: [],
        tools: [],
        modelTools: [],
        instructions: request.systemPrompt,
      },
    });
    await root.configure({
      model: { provider, modelId },
      thinkingLevel: config.thinking ?? "off",
      extensions: [],
      tools: [],
      modelTools: [],
      instructions: request.systemPrompt,
    }, context);
    const submission = await root.submit({
      type: "input",
      content: request.userPrompt,
      requestId: requestKey,
      whenBusy: "reject",
    }, context);
    const settled = await submission.wait(context);
    if (settled.status !== "done") {
      throw new Error(`Pi review agent did not finish: ${settled.reason}`);
    }

    const page = await root.entries({ order: "descending" }, 100, undefined, context);
    const answer = page.items.find((entry) => entry.id === settled.answer && AssistantEntry.is(entry));
    const message = answer?.model?.find((item) => item.role === "assistant");
    const text = responseText(message);
    if (!text.trim()) throw new Error("Pi SDK returned an empty assistant response");
    return text;
  } finally {
    await harness.close(context);
  }
}
