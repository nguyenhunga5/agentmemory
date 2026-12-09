import type { CompressedObservation } from "../types.js";
import type { StateKV } from "../state/kv.js";
import { KV } from "../state/schema.js";
import { logger } from "../logger.js";

// Every stop resent the whole session (8k+ observations, ~100k KV ops); send only unextracted ones.
// mem::graph-extract marks them after persisting, so a failed pass retries on the next stop.
export const GRAPH_EXTRACT_BATCH_SIZE = 500;

async function extractedIds(kv: StateKV, sessionId: string): Promise<Set<string>> {
  try {
    return new Set(await kv.listKeys(KV.graphExtracted(sessionId)));
  } catch (err) {
    logger.warn("graph-extract record unreadable, resending the whole session", {
      sessionId,
      error: err instanceof Error ? err.message : String(err),
    });
    return new Set();
  }
}

export async function unextractedGraphBatches(
  kv: StateKV,
  sessionId: string,
  observations: CompressedObservation[],
  batchSize = GRAPH_EXTRACT_BATCH_SIZE,
): Promise<CompressedObservation[][]> {
  const done = await extractedIds(kv, sessionId);
  const fresh = observations.filter((o) => !o.id || !done.has(o.id));
  const batches: CompressedObservation[][] = [];
  for (let i = 0; i < fresh.length; i += batchSize) batches.push(fresh.slice(i, i + batchSize));
  return batches;
}

export async function markGraphExtracted(
  kv: StateKV,
  observations: CompressedObservation[],
): Promise<void> {
  for (const o of observations) {
    if (o.id && o.sessionId) await kv.set(KV.graphExtracted(o.sessionId), o.id, true);
  }
}
