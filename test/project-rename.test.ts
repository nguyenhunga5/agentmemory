import { createGraphIndexState } from "./helpers/graph-index-state.js";
import { describe, it, expect, vi } from "vitest";

vi.mock("../src/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
const lessonIndex = vi.hoisted(() => ({ resets: 0 }));
vi.mock("../src/functions/lessons.js", () => ({
  resetLessonIndex: () => { lessonIndex.resets++; },
}));

import { renameProject, RENAMED_SCOPES } from "../src/functions/project-rename.js";
import { registerProjectRenameApi } from "../src/triggers/project-rename-api.js";
import { KV } from "../src/state/schema.js";

function seeded() {
  const state = createGraphIndexState();
  const put = (scope: string, key: string, value: Record<string, unknown>) => {
    const rows = state.store.get(scope) ?? new Map<string, unknown>();
    rows.set(key, value);
    state.store.set(scope, rows);
  };
  put(KV.sessions, "s1", { id: "s1", project: "TonyProxy", cwd: "/a", observationCount: 4 });
  put(KV.sessions, "s2", { id: "s2", project: "tonyproxy", cwd: "/b" });
  put(KV.sessions, "s3", { id: "s3", project: "client-app-macos", cwd: "/c" });
  put(KV.memories, "m1", { id: "m1", project: "TonyProxy", content: "x" });
  put(KV.memories, "m2", { id: "m2", content: "unscoped" });
  put(KV.summaries, "s1", { sessionId: "s1", project: "TonyProxy" });
  put(KV.lessons, "l1", { id: "l1", project: "TonyProxy" });
  put(KV.projectSessionsIndex, "TonyProxy", [{ id: "s1" }]);
  put(KV.projectSessionsIndex, "tonyproxy", [{ id: "s2" }]);
  put(KV.projectSessionsIndex, "client-app-macos", [{ id: "s3" }]);
  put(KV.profiles, "TonyProxy", { project: "TonyProxy" });
  return state;
}

const project = (state: ReturnType<typeof seeded>, scope: string, key: string) =>
  (state.store.get(scope)?.get(key) as { project?: string } | undefined)?.project;

describe("renameProject", () => {
  it("sends only set ops, the one kind the production sqlite store accepts", async () => {
    const state = seeded();
    const update = vi.spyOn(state.kv, "update");
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", undo: true, dryRun: false });
    const types = update.mock.calls.flatMap(([, , ops]) => (ops as Array<{ type: string }>).map((o) => o.type));
    expect(new Set(types)).toEqual(new Set(["set"]));
  });

  it("dry run counts every record it would move and changes nothing", async () => {
    const state = seeded();
    const result = await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy" });
    expect(result).toMatchObject({ dryRun: true, counts: { [KV.sessions]: 1, [KV.memories]: 1, [KV.summaries]: 1, [KV.lessons]: 1 } });
    expect(project(state, KV.sessions, "s1")).toBe("TonyProxy");
    expect(state.store.get(KV.projectSessionsIndex)?.has("TonyProxy")).toBe(true);
  });

  it("moves only records of the old project and keeps their other fields", async () => {
    const state = seeded();
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    expect(state.store.get(KV.sessions)?.get("s1")).toEqual({
      id: "s1", project: "tonyproxy", cwd: "/a", observationCount: 4, projectRenamedFrom: "TonyProxy",
    });
    expect(project(state, KV.memories, "m1")).toBe("tonyproxy");
    expect(project(state, KV.summaries, "s1")).toBe("tonyproxy");
    expect(project(state, KV.lessons, "l1")).toBe("tonyproxy");
    expect(project(state, KV.sessions, "s3")).toBe("client-app-macos");
    expect(project(state, KV.memories, "m2")).toBeUndefined();
  });

  it("drops the cached session index and profile of both names so they rebuild", async () => {
    const state = seeded();
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    const index = state.store.get(KV.projectSessionsIndex)!;
    expect(index.has("TonyProxy")).toBe(false);
    expect(index.has("tonyproxy")).toBe(false);
    expect(index.has("client-app-macos")).toBe(true);
    expect(state.store.get(KV.profiles)?.has("TonyProxy")).toBe(false);
  });

  it("undo moves back only the records this rename moved, even when the new name had its own", async () => {
    const state = seeded();
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    const undone = await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", undo: true, dryRun: false });
    expect(undone.counts[KV.sessions]).toBe(1);
    expect(state.store.get(KV.sessions)?.get("s1")).toEqual({
      id: "s1", project: "TonyProxy", cwd: "/a", observationCount: 4, projectRenamedFrom: null,
    });
    expect(project(state, KV.sessions, "s2")).toBe("tonyproxy");
    expect(project(state, KV.memories, "m1")).toBe("TonyProxy");
  });

  it("makes the lesson cache reload after a real run only", async () => {
    const state = seeded();
    lessonIndex.resets = 0;
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy" });
    expect(lessonIndex.resets).toBe(0);
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    expect(lessonIndex.resets).toBe(1);
  });

  it("is safe to run again", async () => {
    const state = seeded();
    await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    const again = await renameProject(state.kv, { from: "TonyProxy", to: "tonyproxy", dryRun: false });
    expect(Object.values(again.counts).every((n) => n === 0)).toBe(true);
  });

  it.each([
    [{ from: "", to: "b" }],
    [{ from: "a", to: "  " }],
    [{ from: "a", to: "a" }],
    [{ from: 5, to: "b" }],
    [{ from: "a", to: "x".repeat(201) }],
  ])("rejects %j", async (input) => {
    const state = seeded();
    await expect(renameProject(state.kv, input as never)).rejects.toThrow();
  });

  it("covers every store that keeps a project field", () => {
    expect(RENAMED_SCOPES).toEqual(expect.arrayContaining([
      KV.sessions, KV.memories, KV.summaries, KV.lessons, KV.crystals, KV.actions, KV.insights, KV.sketches,
    ]));
  });
});

describe("POST /agentmemory/admin/project-rename", () => {
  function api() {
    const state = seeded();
    const handlers = new Map<string, Function>();
    registerProjectRenameApi(
      { registerFunction: (id: string, h: Function) => handlers.set(id, h), registerTrigger: () => {} } as never,
      state.kv,
      "test-secret",
    );
    return { state, call: handlers.get("api::project-rename")! };
  }

  it("requires the secret", async () => {
    const { state, call } = api();
    const res = await call({ headers: {}, body: { from: "TonyProxy", to: "tonyproxy", dryRun: false } });
    expect(res.status_code).toBe(401);
    expect(project(state, KV.sessions, "s1")).toBe("TonyProxy");
  });

  it("dry-runs unless dryRun is exactly false", async () => {
    const { state, call } = api();
    const res = await call({ headers: { authorization: "Bearer test-secret" }, body: { from: "TonyProxy", to: "tonyproxy" } });
    expect(res.status_code).toBe(200);
    expect(res.body.dryRun).toBe(true);
    expect(project(state, KV.sessions, "s1")).toBe("TonyProxy");
  });

  it("returns 400 for a bad request", async () => {
    const { call } = api();
    const res = await call({ headers: { authorization: "Bearer test-secret" }, body: { from: "a", to: "a" } });
    expect(res.status_code).toBe(400);
  });
});
