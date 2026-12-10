import { existsSync } from "node:fs";

export interface SessionPlace {
  project: string;
  cwd: string;
}

export interface RenamePlan {
  renames: Array<{ from: string; to: string; sessions: number }>;
  conflicts: Array<{ project: string; targets: string[] }>;
  unresolved: Array<{ project: string; sessions: number }>;
}

const WORKTREE_SEGMENT = /[\\/]\.claude[\\/]worktrees[\\/]/;

// A deleted Claude worktree still names its repo: the path before .claude/worktrees.
export function checkoutForCwd(cwd: string): string | undefined {
  if (!cwd) return undefined;
  if (existsSync(cwd)) return cwd;
  const match = WORKTREE_SEGMENT.exec(cwd);
  const repo = match ? cwd.slice(0, match.index) : undefined;
  return repo && existsSync(repo) ? repo : undefined;
}

// Rename only when every resolvable session agrees; anything ambiguous is reported, not guessed.
export function planRenames(
  sessions: SessionPlace[],
  resolve: (cwd: string) => string | undefined,
): RenamePlan {
  const byProject = new Map<string, { count: number; targets: Set<string> }>();
  for (const { project, cwd } of sessions) {
    if (!project) continue;
    const entry = byProject.get(project) ?? { count: 0, targets: new Set<string>() };
    entry.count++;
    const target = resolve(cwd);
    if (target) entry.targets.add(target);
    byProject.set(project, entry);
  }
  const plan: RenamePlan = { renames: [], conflicts: [], unresolved: [] };
  for (const [project, { count, targets }] of [...byProject].sort(([a], [b]) => a.localeCompare(b))) {
    const [only] = targets;
    if (targets.size === 0) plan.unresolved.push({ project, sessions: count });
    else if (targets.size > 1) plan.conflicts.push({ project, targets: [...targets].sort() });
    else if (only !== project) plan.renames.push({ from: project, to: only, sessions: count });
  }
  return plan;
}
