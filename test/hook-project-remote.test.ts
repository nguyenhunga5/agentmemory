import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveProject } from "../src/hooks/_project.js";
import { remoteRepoNameFromConfig, repoNameFromRemote } from "../src/hooks/_project-remote.js";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, stdio: "ignore" });

describe("repoNameFromRemote", () => {
  it.each([
    ["git@gitlab.com:team/TonyProxy.git", "TonyProxy"],
    ["https://github.com/team/tonyproxy.git", "tonyproxy"],
    ["https://user:secret-token@gitlab.com/team/sub/client-app.git/", "client-app"],
    ["ssh://git@host:2222/team/repo-name", "repo-name"],
    ["C:\\repos\\Local Repo.git", "Local Repo"],
    ["/srv/git/plain", "plain"],
  ])("%s -> %s", (url, name) => {
    expect(repoNameFromRemote(url)).toBe(name);
  });

  it.each(["", "   ", ".git", "https://host/"])("rejects %j", (url) => {
    expect(repoNameFromRemote(url)).toBeUndefined();
  });
});

describe("resolveProject names a repo after its remote", () => {
  let root: string;

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "amem-remote-")));
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  beforeEach(() => {
    delete process.env.AGENTMEMORY_PROJECT_NAME;
  });

  function repo(dir: string, remotes: Record<string, string>): string {
    const path = join(root, dir);
    mkdirSync(path, { recursive: true });
    git(path, "init", "--quiet");
    for (const [name, url] of Object.entries(remotes)) git(path, "remote", "add", name, url);
    return path;
  }

  it("uses the origin repo name, not the checkout directory name", () => {
    const dir = repo("tp-clone-on-windows", { origin: "git@gitlab.com:team/TonyProxy.git" });
    expect(resolveProject(dir)).toBe("TonyProxy");
    expect(resolveProject(join(dir))).toBe("TonyProxy");
  });

  it("prefers origin over other remotes", () => {
    const dir = repo("multi", { upstream: "https://x/up/other.git", origin: "https://x/me/mine.git" });
    expect(resolveProject(dir)).toBe("mine");
  });

  it("falls back to the first remote when there is no origin", () => {
    const dir = repo("no-origin", { gitlab: "https://x/team/only-remote.git" });
    expect(resolveProject(dir)).toBe("only-remote");
  });

  it("falls back to the repo directory when there is no remote", () => {
    const dir = repo("no-remote-repo", {});
    expect(resolveProject(dir)).toBe("no-remote-repo");
  });

  it("names a linked worktree after the shared remote", () => {
    const main = repo("main-checkout", { origin: "https://x/team/Shared.git" });
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "--allow-empty", "-qm", "init"], { cwd: main });
    const wt = join(main, ".claude", "worktrees", "feature-x");
    git(main, "worktree", "add", "-q", wt);
    expect(resolveProject(wt)).toBe("Shared");
  });

  it("env override still wins over the remote", () => {
    const dir = repo("env-wins", { origin: "https://x/team/remote-name.git" });
    process.env.AGENTMEMORY_PROJECT_NAME = "pinned";
    expect(resolveProject(dir)).toBe("pinned");
  });
});

describe("remoteRepoNameFromConfig", () => {
  it("reads origin from a git config file", () => {
    const config = [
      "[core]", "\tbare = false",
      '[remote "upstream"]', "\turl = https://x/up/other.git",
      '[remote "origin"]', '\tURL = "git@gitlab.com:team/TonyProxy.git"', "\tfetch = +refs/heads/*:refs/remotes/origin/*",
    ].join("\n");
    expect(remoteRepoNameFromConfig(config)).toBe("TonyProxy");
  });

  it("uses the first remote without origin, and nothing without remotes", () => {
    expect(remoteRepoNameFromConfig('[remote "gl"]\n  url = https://x/a/first.git\n[remote "b"]\n  url = https://x/b/second')).toBe("first");
    expect(remoteRepoNameFromConfig("[core]\n  bare = false\n")).toBeUndefined();
  });
});
