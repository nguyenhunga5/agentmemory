import { createGraphIndexState } from "./helpers/graph-index-state.js";
import { initializeGraphIndex } from "../src/state/graph-retrieval-index.js";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

vi.mock("../src/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  markGraphExtracted,
  unextractedGraphBatches,
} from "../src/functions/graph-extract-delta.js";
import { registerGraphFunction } from "../src/functions/graph.js";
import { KV } from "../src/state/schema.js";
import type { CompressedObservation } from "../src/types.js";

function obs(sessionId: string, ...ids: string[]): CompressedObservation[] {
  return ids.map((id) => ({
    id,
    sessionId,
    timestamp: "2026-12-09T10:00:00Z",
    type: "file_edit",
    title: `obs ${id}`,
    facts: [],
    narrative: "",
    concepts: [`concept-${id}`],
    files: [`src/${id}.ts`],
    importance: 5,
  }));
}

const ids = (batches: CompressedObservation[][]) => batches.map((b) => b.map((o) => o.id));

describe("unextractedGraphBatches", () => {
  it("first stop sends every observation, split into bounded batches", async () => {
    const { kv } = createGraphIndexState();
    const batches = await unextractedGraphBatches(kv, "s1", obs("s1", "a", "b", "c", "d", "e"), 2);
    expect(ids(batches)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
  });

  it("queueing alone marks nothing, so a failed extraction is resent next stop", async () => {
    const { kv } = createGraphIndexState();
    await unextractedGraphBatches(kv, "s1", obs("s1", "a", "b"));
    expect(ids(await unextractedGraphBatches(kv, "s1", obs("s1", "a", "b")))).toEqual([["a", "b"]]);
  });

  it("a later stop sends only observations not yet extracted", async () => {
    const { kv } = createGraphIndexState();
    await markGraphExtracted(kv, obs("s1", "a", "b"));
    expect(await unextractedGraphBatches(kv, "s1", obs("s1", "a", "b"))).toEqual([]);
    expect(ids(await unextractedGraphBatches(kv, "s1", obs("s1", "a", "b", "c")))).toEqual([["c"]]);
  });

  it("marks land in each observation's own session", async () => {
    const { kv, store } = createGraphIndexState();
    await markGraphExtracted(kv, [...obs("s1", "a"), ...obs("s2", "b")]);
    expect(store.has(KV.graphExtracted("s1"))).toBe(true);
    expect(store.has(KV.graphExtracted("s2"))).toBe(true);
    expect(ids(await unextractedGraphBatches(kv, "s2", obs("s2", "a", "b")))).toEqual([["a"]]);
  });

  it("keeps the scope name the deploy patch already wrote, so nothing re-extracts", () => {
    expect(KV.graphExtracted("s1")).toBe("fork:graph-extracted:s1");
  });

  // Fail open: an unreadable record must not drop the stop's extraction.
  it("an unreadable record falls back to sending the whole session", async () => {
    const state = createGraphIndexState();
    state.intercept(async (id) => {
      if (id === "state::list_keys") throw new Error("kv unreadable");
    });
    const batches = await unextractedGraphBatches(state.kv, "s1", obs("s1", "a", "b"));
    expect(ids(batches)).toEqual([["a", "b"]]);
  });
});

describe("mem::graph-extract marks observations", () => {
  const ORIG_FLAG = process.env["GRAPH_EXTRACTION_ENABLED"];
  let state: ReturnType<typeof createGraphIndexState>;
  let functions: Map<string, Function>;
  const provider = { name: "test", compress: vi.fn(), summarize: vi.fn() };

  beforeEach(async () => {
    state = createGraphIndexState();
    await initializeGraphIndex(state.kv, { status: "ready" });
    functions = new Map();
    const sdk = {
      registerFunction: (idOrOpts: string | { id: string }, handler: Function) =>
        functions.set(typeof idOrOpts === "string" ? idOrOpts : idOrOpts.id, handler),
      registerTrigger: () => {},
      trigger: async () => ({}),
    };
    registerGraphFunction(sdk as never, state.kv as never, provider as never);
  });

  afterEach(() => {
    if (ORIG_FLAG === undefined) delete process.env["GRAPH_EXTRACTION_ENABLED"];
    else process.env["GRAPH_EXTRACTION_ENABLED"] = ORIG_FLAG;
  });

  it("marks them once the graph is persisted", async () => {
    delete process.env["GRAPH_EXTRACTION_ENABLED"];
    const result = await functions.get("mem::graph-extract")!({ observations: obs("s1", "a", "b") });
    expect(result.success).toBe(true);
    expect(await unextractedGraphBatches(state.kv, "s1", obs("s1", "a", "b", "c"))).toEqual([obs("s1", "c")]);
  });

  it("leaves them unmarked when the LLM pass fails, so the next stop retries", async () => {
    process.env["GRAPH_EXTRACTION_ENABLED"] = "true";
    provider.compress.mockRejectedValueOnce(new Error("llm down"));
    await functions.get("mem::graph-extract")!({ observations: obs("s1", "a") });
    expect(ids(await unextractedGraphBatches(state.kv, "s1", obs("s1", "a")))).toEqual([["a"]]);
  });
});
