import { closeSync, fstatSync, openSync, readSync } from "node:fs";

export type TranscriptBlock = { type?: string; text?: string };
export type TranscriptLine = {
  role?: string;
  type?: string;
  source?: string;
  content?: unknown;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  promptId?: string;
  timestamp?: string;
  message?: { role?: string; content?: string | TranscriptBlock[] };
};

export function turnTexts(content: string | TranscriptBlock[] | undefined): string[] {
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];
  const texts: string[] = [];
  for (const block of content) {
    if (block?.type === "text" && typeof block.text === "string") {
      texts.push(block.text);
    }
  }
  return texts;
}

// Transcripts grow past 50MB; the summary /compact just wrote sits near the end.
const TAIL_BYTES = 8 * 1024 * 1024;

function readTail(path: string, maxBytes: number): string {
  const fd = openSync(path, "r");
  try {
    const size = fstatSync(fd).size;
    const start = Math.max(0, size - maxBytes);
    const buf = Buffer.alloc(size - start);
    readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString("utf-8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(fd);
  }
}

export function lastCompactSummary(path: unknown): string | undefined {
  if (typeof path !== "string" || !path.endsWith(".jsonl")) return undefined;
  let lines: string[];
  try {
    lines = readTail(path, TAIL_BYTES).split("\n");
  } catch {
    return undefined;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].includes('"isCompactSummary"')) continue;
    let msg: TranscriptLine;
    try {
      msg = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (msg?.isCompactSummary !== true) continue;
    const text = turnTexts(msg.message?.content).join("\n").trim();
    if (text) return text;
  }
  return undefined;
}
