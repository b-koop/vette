import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai/models";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeJsonlStorage } from "@earendil-works/pi-durable/storage/jsonl/node";
import type { ReviewJournal, ReviewReport, ReviewStage } from "./review-schema.js";

const context = BACKGROUND_CONTEXT;
const ENTRY_KIND = "vette.review-state";
type ReviewState = { runKey: string; status: "started" | "completed" | ReviewStage; report?: ReviewReport };

/**
 * Persist review-stage checkpoints and idempotent PR publication state in
 * pi-durable JSONL storage. Configure VETTE_DURABLE_DIR to a persistent
 * runner volume to retain them across process restarts.
 */
export async function withDurableReview<T extends { status: string; report?: ReviewReport }>(
  runKey: string,
  review: (journal: ReviewJournal) => Promise<T>,
  restore: (report: ReviewReport) => T,
  publish?: (result: T) => Promise<void>,
): Promise<T> {
  const storageRoot = process.env.VETTE_DURABLE_DIR || path.join(tmpdir(), "vette-durable");
  const runId = createHash("sha256").update(runKey).digest("hex");
  const harness = await Harness.open(
    await openNodeJsonlStorage(path.join(storageRoot, runId), context, { fsync: true }),
    { models: createModels(), registry: createRegistry() },
    context,
  );

  try {
    const root = await harness.root(context);
    const history = await root.entries({ order: "descending" }, 100, undefined, context);
    const states = history.items
      .filter((entry) => entry.kind === ENTRY_KIND && entry.data && typeof entry.data === "object")
      .map((entry) => entry.data as ReviewState);
    const cached = states.find((state) => {
      return state.runKey === runKey && state.status === "completed" && Boolean(state.report);
    });
    if (cached?.report) {
      const result = restore(cached.report);
      if (publish && !states.some((state) => state.runKey === runKey && state.status === "published")) {
        await publish(result);
        await root.submit({ type: "write", entry: { kind: ENTRY_KIND, data: { runKey, status: "published", report: cached.report } } }, context);
      }
      return result;
    }

    const journal: ReviewJournal = {
      get: async (stage: ReviewStage) => states.find((state) => state.runKey === runKey && state.status === stage)?.report,
      save: async (stage, report) => {
        await root.submit({ type: "write", entry: { kind: ENTRY_KIND, data: { runKey, status: stage, report } } }, context);
      },
    };
    if (!states.some((state) => state.runKey === runKey && state.status === "started")) {
      await root.submit({ type: "write", entry: { kind: ENTRY_KIND, data: { runKey, status: "started" } } }, context);
    }
    const result = await review(journal);
    if (result.status === "success" && result.report) {
      await root.submit({
        type: "write",
        entry: { kind: ENTRY_KIND, data: { runKey, status: "completed", report: result.report } },
      }, context);
      if (publish) {
        await publish(result);
        await root.submit({
          type: "write",
          entry: { kind: ENTRY_KIND, data: { runKey, status: "published", report: result.report } },
        }, context);
      }
    }
    return result;
  } finally {
    await harness.close(context);
  }
}
