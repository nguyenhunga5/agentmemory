import { describe, it, expect } from "vitest";
import { weightByObservationType } from "../src/state/observation-type-weight.js";
import type { HybridSearchResult } from "../src/types.js";

// Single-stream RRF scores: rank n scores 61 / (60 + n), so ranks 1..20 span 1.0..0.7625.
const rankScore = (rank: number) => 61 / (60 + rank);

function hit(id: string, type: string | undefined, combinedScore: number): HybridSearchResult {
  return {
    observation: { id, type } as HybridSearchResult["observation"],
    bm25Score: 0,
    vectorScore: 0,
    graphScore: 0,
    combinedScore,
    sessionId: "ses_1",
  };
}
const ids = (results: HybridSearchResult[]) => results.map((r) => r.observation.id);

describe("weightByObservationType", () => {
  it("lifts a close task above the file reads that led to it", () => {
    const results = [hit("read1", "file_read", 1.003), hit("read2", "file_read", 0.975), hit("task", "task", 0.915)];
    expect(ids(weightByObservationType(results))).toEqual(["task", "read1", "read2"]);
  });

  it("lifts decisions and discoveries above close command runs and searches", () => {
    const results = [hit("cmd", "command_run", 1), hit("grep", "search", 1), hit("dec", "decision", 0.9), hit("disc", "discovery", 0.9)];
    expect(ids(weightByObservationType(results)).slice(0, 2)).toEqual(["dec", "disc"]);
  });

  it("keeps the top-ranked file read above a decision ranked 20th", () => {
    const results = [hit("read", "file_read", rankScore(1)), hit("dec", "decision", rankScore(20))];
    expect(ids(weightByObservationType(results))).toEqual(["read", "dec"]);
  });

  it("gives errors only a small lift", () => {
    const close = [hit("conv", "conversation", 1), hit("err", "error", 0.96)];
    const far = [hit("conv", "conversation", 1), hit("err", "error", 0.9)];
    expect(ids(weightByObservationType(close))).toEqual(["err", "conv"]);
    expect(ids(weightByObservationType(far))).toEqual(["conv", "err"]);
  });

  it("keeps the score of unknown, missing and prototype-named types", () => {
    const out = weightByObservationType([
      hit("conv", "conversation", 0.7),
      hit("none", undefined, 0.6),
      hit("odd", "made_up", 0.5),
      hit("proto", "constructor", 0.4),
    ]);
    expect(out.map((r) => r.combinedScore)).toEqual([0.7, 0.6, 0.5, 0.4]);
  });

  it("keeps the incoming order for equal weighted scores", () => {
    const results = [hit("a", "conversation", 0.8), hit("b", "file_edit", 0.8), hit("c", "other", 0.8)];
    expect(ids(weightByObservationType(results))).toEqual(["a", "b", "c"]);
  });

  it("returns the same rows without touching the input", () => {
    const results = [hit("read", "file_read", 1), hit("task", "task", 0.9)];
    const snapshot = structuredClone(results);
    const out = weightByObservationType(results);
    expect(results).toEqual(snapshot);
    expect(new Set(ids(out))).toEqual(new Set(ids(results)));
    expect(out.find((r) => r.observation.id === "task")!.observation).toBe(results[1].observation);
  });

  it("leaves an empty list empty", () => {
    expect(weightByObservationType([])).toEqual([]);
  });
});
