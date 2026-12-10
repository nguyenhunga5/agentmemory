import { stripPrivateData } from "../functions/privacy.js";
import { COMPACT_SUMMARY_CONCEPT } from "../functions/context-noise.js";
import { lastCompactSummary } from "./_transcript.js";

const SessionStartSource = { compact: "compact" } as const;
const REMEMBER_TIMEOUT_MS = 3000;
const MAX_CONTENT_CHARS = 32_000;

function enabled(): boolean {
  return process.env["AGENTMEMORY_COMPACT_REMEMBER"] !== "false";
}

// The summary is the only record of what /compact dropped; keep it as a searchable memory.
export function rememberCompactSummary(
  data: Record<string, unknown>,
  ctx: { restUrl: string; headers: Record<string, string>; sessionId: string; project: string },
): Promise<void> | undefined {
  if (data.source !== SessionStartSource.compact || !enabled()) return undefined;
  const summary = lastCompactSummary(data.transcript_path);
  if (!summary) return undefined;
  const header = `Claude Code compact summary (session ${ctx.sessionId}, project ${ctx.project})\n\n`;
  const content = (header + stripPrivateData(summary)).slice(0, MAX_CONTENT_CHARS);
  return fetch(`${ctx.restUrl}/agentmemory/remember`, {
    method: "POST",
    headers: ctx.headers,
    body: JSON.stringify({ content, type: "fact", concepts: [COMPACT_SUMMARY_CONCEPT], project: ctx.project }),
    signal: AbortSignal.timeout(REMEMBER_TIMEOUT_MS),
  }).then(
    () => undefined,
    () => undefined,
  );
}
