import { basename, dirname } from "node:path";
import { findRepository, type GitRepository } from "./_git-dir.js";
import { remoteRepoName } from "./_project-remote.js";

// Resolution order: AGENTMEMORY_PROJECT_NAME env, git remote repo name,
// main repository basename, then cwd basename.
export function resolveProject(cwd?: string): string {
  const explicit = process.env["AGENTMEMORY_PROJECT_NAME"];
  if (explicit && explicit.trim()) return explicit.trim();
  const dir = cwd && cwd.trim() ? cwd : process.cwd();
  const repo = findRepository(dir);
  if (!repo) return basename(dir);
  return remoteRepoName(repo.commonDir) ?? basename(repositoryRoot(repo));
}

// A linked worktree shares <main>/.git; a submodule's git dir lives elsewhere and keeps its own name.
function repositoryRoot({ top, gitDir, commonDir }: GitRepository): string {
  if (gitDir === commonDir || basename(commonDir) !== ".git") return top;
  return dirname(commonDir);
}

export function hookCwd(data: Record<string, unknown> | null | undefined): string | undefined {
  if (!data || typeof data !== "object") return undefined;
  if (typeof data.cwd === "string" && data.cwd.trim()) return data.cwd;
  const roots = data.workspace_roots;
  if (Array.isArray(roots)) {
    for (const root of roots) {
      if (typeof root === "string" && root.trim()) return root;
    }
  }
  const projectDir =
    process.env["DEVIN_PROJECT_DIR"] || process.env["CLAUDE_PROJECT_DIR"];
  if (projectDir && projectDir.trim()) return projectDir;
  return undefined;
}
