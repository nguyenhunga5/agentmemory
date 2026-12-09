import { createGraphIndexState } from "./helpers/graph-index-state.js";
import { describe, it, expect, vi } from "vitest";

vi.mock("../src/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("../src/config.js", () => ({
  getAgentId: vi.fn(() => undefined),
  isAgentScopeIsolated: vi.fn(() => false),
  isConsolidationEnabled: vi.fn(() => false),
  isGraphExtractionEnabled: vi.fn(() => false),
  getConsolidationCooldownMs: vi.fn(() => 300000),
  detectLlmProviderKind: vi.fn(() => "noop"),
}));

vi.mock("../src/functions/slots.js", () => ({
  isReflectEnabled: vi.fn(() => false),
}));

import { registerEventTriggers } from "../src/triggers/events.js";
import { markGraphExtracted } from "../src/functions/graph-extract-delta.js";
import { KV } from "../src/state/schema.js";
import type { CompressedObservation } from "../src/types.js";

type Handler = (data: { sessionId: string }) => Promise<unknown>;

function compressed(count: number, from = 0): CompressedObservation[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `o${from + i}`,
    sessionId: "s1",
    timestamp: "2026-12-09T10:00:00Z",
    type: "file_edit",
    title: `obs ${from + i}`,
    facts: [],
    narrative: "",
    concepts: [],
    files: [],
    importance: 5,
  }));
}

async function stop(observations: CompressedObservation[], seed?: (kv: any) => Promise<void>) {
  const state = createGraphIndexState();
  for (const o of observations) await state.kv.set(KV.observations("s1"), o.id, o);
  await seed?.(state.kv);
  const handlers = new Map<string, Handler>();
  const trigger = vi.fn(async (input: { function_id: string }) =>
    input.function_id === "mem::summarize" ? { summary: "s" } : { ok: true });
  registerEventTriggers(
    { registerFunction: (id: string, h: Handler) => handlers.set(id, h), registerTrigger: () => {}, trigger } as never,
    state.kv as never,
  );
  await handlers.get("event::session::stopped")!({ sessionId: "s1" });
  return trigger.mock.calls
    .map((c) => c[0] as { function_id: string; payload: { observations: CompressedObservation[] } })
    .filter((c) => c.function_id === "mem::graph-extract")
    .map((c) => c.payload.observations.map((o) => o.id));
}

describe("event::session::stopped graph-extract delta", () => {
  it("sends a large session in batches of at most 500", async () => {
    const batches = await stop(compressed(1200));
    expect(batches.map((b) => b.length)).toEqual([500, 500, 200]);
  });

  it("sends only observations not extracted yet", async () => {
    const batches = await stop(compressed(5), (kv) => markGraphExtracted(kv, compressed(3)));
    expect(batches).toEqual([["o3", "o4"]]);
  });

  it("sends nothing when every observation is already extracted", async () => {
    expect(await stop(compressed(3), (kv) => markGraphExtracted(kv, compressed(3)))).toEqual([]);
  });
});
