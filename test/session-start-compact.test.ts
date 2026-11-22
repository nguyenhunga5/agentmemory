import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createServer } from "node:http";
import { spawn } from "node:child_process";

const script = join(resolve(__dirname, ".."), "plugin", "scripts", "session-start.mjs");
const HOST_ENV_KEYS = ["AGENTMEMORY_INJECT_CONTEXT", "AGENTMEMORY_COMPACT_REMEMBER", "DEVIN_PROJECT_DIR", "FACTORY_PROJECT_DIR", "DROID_PLUGIN_ROOT"];
const REMEMBER = "/agentmemory/remember";
const START = "/agentmemory/session/start";

type Seen = { path: string; body: Record<string, unknown> };
type Run = { seen: Seen[]; code: number | null; ms: number };

const line = (o: Record<string, unknown>) => JSON.stringify(o);
const turn = (text: string) => line({ type: "user", message: { role: "user", content: text } });
const summary = (content: unknown) => line({ type: "user", isCompactSummary: true, message: { role: "user", content } });

function transcript(lines: string[], name = "t.jsonl"): string {
  const path = join(mkdtempSync(join(tmpdir(), "am-compact-")), name);
  writeFileSync(path, `${lines.join("\n")}\n`);
  return path;
}

async function spawnHook(payload: Record<string, unknown>, url: string, env: Record<string, string>): Promise<{ code: number | null; ms: number }> {
  const baseEnv: Record<string, string | undefined> = { ...process.env };
  for (const k of HOST_ENV_KEYS) delete baseEnv[k];
  const started = Date.now();
  const child = spawn(process.execPath, [script], {
    env: { ...baseEnv, AGENTMEMORY_URL: url, AGENTMEMORY_SECRET: "", AGENTMEMORY_PROJECT_NAME: "proj-x", ...env },
    stdio: ["pipe", "ignore", "ignore"],
  });
  child.stdin.end(JSON.stringify(payload));
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error("session-start timed out")); }, 8000);
    child.on("error", reject);
    child.on("close", (code) => { clearTimeout(timer); resolveExit({ code, ms: Date.now() - started }); });
  });
}

async function run(payload: Record<string, unknown>, env: Record<string, string> = {}): Promise<Run> {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      seen.push({ path: req.url ?? "", body: raw ? JSON.parse(raw) : {} });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no TCP port");
  try {
    const exit = await spawnHook(payload, `http://127.0.0.1:${address.port}`, env);
    return { seen, ...exit };
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

const compact = (transcript_path: unknown) => ({
  session_id: "ses-c1", cwd: "/repo", hook_event_name: "SessionStart", source: "compact", transcript_path,
});
const remembered = (r: Run) => r.seen.filter((s) => s.path === REMEMBER);

describe("session-start remembers the compact summary", () => {
  it("posts the summary with session, project and tag after /compact", async () => {
    const path = transcript([turn("hi"), summary("Summary:\n1. Fixed the deploy cache.")]);
    const r = await run(compact(path));
    const [mem] = remembered(r);
    expect(mem.body).toMatchObject({ type: "fact", concepts: ["compact-summary"], project: "proj-x" });
    expect(mem.body.content).toContain("Fixed the deploy cache.");
    expect(mem.body.content).toContain("ses-c1");
    expect(r.seen.some((s) => s.path === START)).toBe(true);
    expect(r.code).toBe(0);
  });

  it("sends only the latest summary when the transcript has several", async () => {
    const path = transcript([summary("OLD summary"), turn("more work"), summary([{ type: "text", text: "NEW summary" }])]);
    const [mem] = remembered(await run(compact(path)));
    expect(mem.body.content).toContain("NEW summary");
    expect(mem.body.content).not.toContain("OLD summary");
  });

  it("redacts secrets before they leave the machine", async () => {
    const path = transcript([summary("token used: ghp_" + "a".repeat(36))]);
    const [mem] = remembered(await run(compact(path)));
    expect(mem.body.content).toContain("[REDACTED_SECRET]");
    expect(mem.body.content).not.toContain("ghp_aaaa");
  });

  it("caps a huge summary so one compact cannot flood the store", async () => {
    const path = transcript([summary("x".repeat(100_000))]);
    const [mem] = remembered(await run(compact(path)));
    expect((mem.body.content as string).length).toBeLessThanOrEqual(32_000);
  });

  it("sends nothing on startup or resume", async () => {
    const path = transcript([summary("Summary: stale")]);
    for (const source of ["startup", "resume"]) {
      const r = await run({ ...compact(path), source });
      expect(remembered(r)).toEqual([]);
      expect(r.seen.some((s) => s.path === START)).toBe(true);
    }
  });

  it("sends nothing when the transcript has no summary, is missing or is not jsonl", async () => {
    const noSummary = transcript([turn("hi")]);
    const notJsonl = transcript([summary("Summary: x")], "t.txt");
    for (const p of [noSummary, notJsonl, "/nonexistent/t.jsonl", 42]) {
      const r = await run(compact(p));
      expect(remembered(r)).toEqual([]);
      expect(r.code).toBe(0);
    }
  });

  it("sends nothing when AGENTMEMORY_COMPACT_REMEMBER=false", async () => {
    const path = transcript([summary("Summary: x")]);
    const r = await run(compact(path), { AGENTMEMORY_COMPACT_REMEMBER: "false" });
    expect(remembered(r)).toEqual([]);
  });

  it("exits 0 quickly when the server is down", async () => {
    const path = transcript([summary("Summary: x")]);
    const exit = await spawnHook(compact(path), "http://127.0.0.1:9", {});
    expect(exit.code).toBe(0);
    expect(exit.ms).toBeLessThan(4000);
  });
});
