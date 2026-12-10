// Context that never helps the next tool call: screenshots, throwaway files,
// tool input stored verbatim, and whole /compact summaries.
export const COMPACT_SUMMARY_CONCEPT = "compact-summary";

const IMAGE_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "ico", "heic",
]);

// Matched against a lowercased path with forward slashes. Claude's scratchpads live
// under the temp dirs and its tool-results under ~/.claude/projects.
const TEMP_SEGMENTS = ["/.claude/projects/", "/appdata/local/temp/"];
const TEMP_PREFIXES = ["/tmp/", "/private/tmp/", "/var/folders/", "/private/var/folders/"];

const RAW_JSON = /^\s*[[{]\s*["{[]/;

export function isNoiseFile(path: string): boolean {
  const normalized = path.replace(/\\/g, "/").toLowerCase();
  const dot = normalized.lastIndexOf(".");
  if (dot > normalized.lastIndexOf("/") && IMAGE_EXTENSIONS.has(normalized.slice(dot + 1))) {
    return true;
  }
  return TEMP_PREFIXES.some((p) => normalized.startsWith(p)) ||
    TEMP_SEGMENTS.some((s) => normalized.includes(s));
}

export function isNoiseObservation(obs: { narrative?: string; concepts?: string[] }): boolean {
  const narrative = obs.narrative?.trim() ?? "";
  if (!narrative || RAW_JSON.test(narrative)) return true;
  return obs.concepts?.includes(COMPACT_SUMMARY_CONCEPT) ?? false;
}
