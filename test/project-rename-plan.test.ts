import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkoutForCwd, planRenames } from "../scripts/project-rename/plan.js";

const names: Record<string, string> = {
  "/p/TonyProxy": "tonyproxy",
  "/p/TonyProxy/sub": "tonyproxy",
  "/p/client": "client-app-macos",
  "/p/Desktop Apps": "tonyapp.org",
  "/p/odd": "odd-a",
  "/p/odd2": "odd-b",
};
const resolve = (cwd: string) => names[cwd];

describe("planRenames", () => {
  it("renames a project when every session it can resolve agrees on one new name", () => {
    const plan = planRenames([
      { project: "TonyProxy", cwd: "/p/TonyProxy" },
      { project: "TonyProxy", cwd: "/p/TonyProxy/sub" },
      { project: "TonyProxy", cwd: "c:\\gone\\TonyProxy" },
      { project: "Desktop Apps", cwd: "/p/Desktop Apps" },
    ], resolve);
    expect(plan.renames).toEqual([
      { from: "Desktop Apps", to: "tonyapp.org", sessions: 1 },
      { from: "TonyProxy", to: "tonyproxy", sessions: 3 },
    ]);
  });

  it("leaves projects whose name already matches", () => {
    const plan = planRenames([{ project: "client-app-macos", cwd: "/p/client" }], resolve);
    expect(plan).toEqual({ renames: [], conflicts: [], unresolved: [] });
  });

  it("reports a project whose sessions resolve to different names instead of guessing", () => {
    const plan = planRenames([
      { project: "mixed", cwd: "/p/odd" },
      { project: "mixed", cwd: "/p/odd2" },
    ], resolve);
    expect(plan.renames).toEqual([]);
    expect(plan.conflicts).toEqual([{ project: "mixed", targets: ["odd-a", "odd-b"] }]);
  });

  it("reports projects with no session on this machine", () => {
    const plan = planRenames([{ project: "TonyProxy-wt-udp-lan", cwd: "/gone" }], resolve);
    expect(plan.unresolved).toEqual([{ project: "TonyProxy-wt-udp-lan", sessions: 1 }]);
  });
});

describe("checkoutForCwd", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "amem-plan-")));
  const repo = join(root, "TonyProxy");
  mkdirSync(join(repo, "src"), { recursive: true });

  it("uses a cwd that still exists", () => {
    expect(checkoutForCwd(join(repo, "src"))).toBe(join(repo, "src"));
  });

  it("maps a deleted Claude worktree to the repo that held it", () => {
    expect(checkoutForCwd(join(repo, ".claude", "worktrees", "gone-123"))).toBe(repo);
  });

  it("gives up on a path that is gone", () => {
    expect(checkoutForCwd(join(root, "nope"))).toBeUndefined();
    expect(checkoutForCwd("")).toBeUndefined();
  });
});
