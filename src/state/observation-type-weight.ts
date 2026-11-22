import type { HybridSearchResult, ObservationType } from "../types.js";

// Tool steps outnumber conclusions about 5:1, so a decision got buried under its file reads.
// RRF scores in the top 20 differ by at most ~1.31x; a 1.1/0.9 spread keeps strong reads on top.
const TYPE_WEIGHTS: ReadonlyMap<ObservationType, number> = new Map<ObservationType, number>([
  ["decision", 1.1],
  ["task", 1.1],
  ["discovery", 1.1],
  ["error", 1.05],
  ["command_run", 0.9],
  ["file_read", 0.9],
  ["search", 0.9],
]);

// Reorders only: same rows as new objects; ties keep the incoming order (Array#sort is stable).
export function weightByObservationType(results: HybridSearchResult[]): HybridSearchResult[] {
  return results
    .map((r) => ({ ...r, combinedScore: r.combinedScore * (TYPE_WEIGHTS.get(r.observation?.type) ?? 1) }))
    .sort((a, b) => b.combinedScore - a.combinedScore);
}
