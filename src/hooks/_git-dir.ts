import { readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";

export interface GitRepository {
  top: string;
  gitDir: string;
  commonDir: string;
}

const GITDIR_LINE = /^gitdir:\s*(.+?)\s*$/m;

// Finds the repository the way git does, without starting git: hooks run on every
// tool call, and a cold git start can exceed the hook budget on Windows.
export function findRepository(start: string): GitRepository | undefined {
  let dir: string;
  try {
    dir = realpathSync(start);
  } catch {
    return undefined;
  }
  const ceilings = ceilingDirectories();
  for (;;) {
    const found = repositoryAt(dir);
    if (found) return found;
    const parent = dirname(dir);
    if (parent === dir || ceilings.has(parent)) return undefined;
    dir = parent;
  }
}

function repositoryAt(top: string): GitRepository | undefined {
  const dotGit = join(top, ".git");
  let gitDir: string;
  try {
    if (statSync(dotGit).isDirectory()) gitDir = dotGit;
    else {
      const target = GITDIR_LINE.exec(readFileSync(dotGit, "utf8"))?.[1];
      if (!target) return undefined;
      gitDir = resolve(top, target);
    }
  } catch {
    return undefined;
  }
  return { top, gitDir, commonDir: commonDirOf(gitDir) };
}

// Linked worktrees name the shared git dir in a `commondir` file.
function commonDirOf(gitDir: string): string {
  try {
    return resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim());
  } catch {
    return gitDir;
  }
}

function ceilingDirectories(): Set<string> {
  const raw = process.env["GIT_CEILING_DIRECTORIES"] ?? "";
  return new Set(raw.split(delimiter).filter(Boolean).map((p) => resolve(p)));
}
