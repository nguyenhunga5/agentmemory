import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Every git process the resolver starts times out, as git does on a cold Windows start.
const spawned = vi.hoisted(() => ({ count: 0 }));
vi.mock("node:child_process", async (original) => {
  const actual = await original<typeof import("node:child_process")>();
  const timeout = () => {
    spawned.count++;
    throw Object.assign(new Error("spawnSync git ETIMEDOUT"), { code: "ETIMEDOUT" });
  };
  return { ...actual, execSync: timeout, execFileSync: timeout };
});

import { resolveProject } from "../src/hooks/_project.js";

const { execFileSync: realExecFileSync } = await vi.importActual<typeof import("node:child_process")>("node:child_process");
const git = (cwd: string, ...args: string[]) =>
  realExecFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "ignore" });

describe("resolveProject without running git", () => {
  let root: string;
  let main: string;

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "amem-nogit-")));
    main = join(root, "TonyProxy");
    mkdirSync(join(main, "CrossPlatform", "src"), { recursive: true });
    git(main, "init", "-q");
    git(main, "remote", "add", "origin", "https://x/team/tonyproxy.git");
    git(main, "commit", "-q", "--allow-empty", "-m", "init");
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  beforeEach(() => {
    delete process.env.AGENTMEMORY_PROJECT_NAME;
    spawned.count = 0;
  });

  it("names a subdirectory after the repo remote, not the subdirectory", () => {
    expect(resolveProject(join(main, "CrossPlatform", "src"))).toBe("tonyproxy");
    expect(spawned.count).toBe(0);
  });

  it("follows a linked worktree's .git file to the shared config", () => {
    const wt = join(main, ".claude", "worktrees", "feat");
    git(main, "worktree", "add", "-q", wt);
    expect(resolveProject(wt)).toBe("tonyproxy");
  });

  it("uses the main checkout name for a worktree of a repo without a remote", () => {
    const local = join(root, "local-only");
    mkdirSync(local);
    git(local, "init", "-q");
    git(local, "commit", "-q", "--allow-empty", "-m", "init");
    const wt = join(root, "local-only-wt");
    git(local, "worktree", "add", "-q", wt);
    expect(resolveProject(wt)).toBe("local-only");
  });

  it("stops at GIT_CEILING_DIRECTORIES like git does", () => {
    const outside = join(main, "CrossPlatform");
    process.env.GIT_CEILING_DIRECTORIES = main;
    try {
      expect(resolveProject(outside)).toBe("CrossPlatform");
    } finally {
      delete process.env.GIT_CEILING_DIRECTORIES;
    }
  });
});
