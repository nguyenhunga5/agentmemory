import { describe, it, expect } from "vitest";
import {
  COMPACT_SUMMARY_CONCEPT,
  isNoiseFile,
  isNoiseObservation,
} from "../src/functions/context-noise.js";

describe("isNoiseFile", () => {
  it.each([
    "/Users/me/shot.png",
    "C:\\Users\\me\\Pictures\\Screen.JPG",
    "assets/logo.webp",
    "/private/tmp/claude-502/proj/scratchpad/notes.md",
    "C:\\Users\\me\\.claude\\projects\\p\\abc\\tool-results\\out.txt",
    "C:\\Users\\me\\AppData\\Local\\Temp\\x.log",
    "/tmp/build.log",
    "/var/folders/xy/T/tmp.txt",
  ])("treats %s as noise", (path) => {
    expect(isNoiseFile(path)).toBe(true);
  });

  it.each([
    "src/hooks/pre-tool-use.ts",
    "/Users/me/Projects/TonyProxy/Package.swift",
    "C:\\code\\tonyproxy\\main.go",
    "docs/temporary-plan.md",
    "src/tmp-helpers.ts",
    "notebooks/scratchpad/analysis.md",
    "/Users/me/repo/tool-results/report.txt",
  ])("keeps %s", (path) => {
    expect(isNoiseFile(path)).toBe(false);
  });
});

describe("isNoiseObservation", () => {
  it("drops raw JSON tool input stored as the narrative", () => {
    expect(isNoiseObservation({ narrative: '{"command":"ls -la","description":"List"}' })).toBe(true);
    expect(isNoiseObservation({ narrative: '  {"file_path":"/a.ts"}' })).toBe(true);
    expect(isNoiseObservation({ narrative: '[{"type":"text"}]' })).toBe(true);
  });

  it("drops empty narratives", () => {
    expect(isNoiseObservation({ narrative: "" })).toBe(true);
    expect(isNoiseObservation({ narrative: "   " })).toBe(true);
    expect(isNoiseObservation({})).toBe(true);
  });

  it("drops compact summaries", () => {
    expect(isNoiseObservation({ narrative: "Summary: ...", concepts: [COMPACT_SUMMARY_CONCEPT] })).toBe(true);
  });

  it("keeps prose narratives, including ones that mention braces later", () => {
    expect(isNoiseObservation({ narrative: "The agent read enrich.ts and found the 4000 char cap." })).toBe(false);
    expect(isNoiseObservation({ narrative: "Config {a: 1} was wrong", concepts: ["config"] })).toBe(false);
  });
});
