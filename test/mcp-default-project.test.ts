import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_PROJECTS, withDefaultProject } from "../src/mcp/default-project.js";
import { createPluginBridge } from "../src/mcp/plugin-bridge.js";
import { handleToolCall } from "../src/mcp/standalone.js";
import { resetHandleForTests } from "../src/mcp/rest-proxy.js";

beforeEach(() => {
  vi.stubEnv("AGENTMEMORY_PROJECT_NAME", "current-repo");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("withDefaultProject", () => {
  it.each([
    "memory_recall", "memory_smart_search", "memory_lesson_recall", "memory_save", "memory_lesson_save",
    "memory_sessions", "memory_timeline", "memory_patterns", "memory_frontier", "memory_next", "memory_insight_list",
  ])(
    "%s defaults to the current project",
    (tool) => {
      expect(withDefaultProject(tool, { query: "q" })).toEqual({ query: "q", project: "current-repo" });
    },
  );

  it("keeps a project the caller named, so another project is one argument away", () => {
    expect(withDefaultProject("memory_smart_search", { project: "TonyProxy" })).toEqual({ project: "TonyProxy" });
  });

  it("passes an invalid project through so the tool still rejects it", () => {
    expect(withDefaultProject("memory_sessions", { project: 5 })).toEqual({ project: 5 });
    expect(withDefaultProject("memory_sessions", { project: " " })).toEqual({ project: " " });
  });

  it("'*' removes the filter to reach every project", () => {
    expect(withDefaultProject("memory_smart_search", { query: "q", project: ALL_PROJECTS })).toEqual({ query: "q" });
  });

  it("leaves other tools and the caller's object untouched", () => {
    const args = { project: undefined, limit: 3 };
    expect(withDefaultProject("memory_export", args)).toBe(args);
    const input = { query: "q" };
    withDefaultProject("memory_recall", input);
    expect(input).toEqual({ query: "q" });
  });
});

describe("MCP clients send the default project", () => {
  function captureBodies(responseBody: string) {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url).endsWith("/livez")) return new Response("ok");
      if (init?.body) bodies.push(JSON.parse(String(init.body)));
      return new Response(responseBody, { headers: { "content-type": "application/json" } });
    }));
    return bodies;
  }

  it("plugin bridge", async () => {
    vi.stubEnv("AGENTMEMORY_URL", "http://127.0.0.1:3111");
    vi.stubEnv("AGENTMEMORY_SECRET", "test-secret");
    const bodies = captureBodies('{"content":[]}');
    await createPluginBridge()("tools/call", { name: "memory_smart_search", arguments: { query: "proxy" } });
    expect(bodies[0]).toEqual({ name: "memory_smart_search", arguments: { query: "proxy", project: "current-repo" } });
  });

  it("standalone proxy", async () => {
    resetHandleForTests();
    vi.stubEnv("AGENTMEMORY_URL", "http://127.0.0.1:3111");
    const bodies = captureBodies('{"results":[]}');
    await handleToolCall("memory_smart_search", { query: "proxy" });
    resetHandleForTests();
    expect(bodies.at(-1)).toMatchObject({ query: "proxy", project: "current-repo" });
  });
});
