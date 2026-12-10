import { resolveProject } from "../hooks/_project.js";

// Pass as `project` to search every project, or to save without one.
export const ALL_PROJECTS = "*";

const PROJECT_SCOPED_TOOLS: ReadonlySet<string> = new Set([
  "memory_recall",
  "memory_smart_search",
  "memory_lesson_recall",
  "memory_save",
  "memory_lesson_save",
  "memory_sessions",
  "memory_timeline",
  "memory_patterns",
  "memory_frontier",
  "memory_next",
  "memory_insight_list",
]);

// Memory stays inside the open project unless the caller names another one.
export function withDefaultProject(
  tool: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (!PROJECT_SCOPED_TOOLS.has(tool)) return args;
  const { project, ...rest } = args;
  if (typeof project === "string" && project.trim() === ALL_PROJECTS) return rest;
  if (project !== undefined) return args;
  return { ...args, project: openProject() };
}

// The MCP process serves one project, so git runs once, not per tool call.
const resolved = new Map<string, string>();

function openProject(): string {
  const dir = process.env["CLAUDE_PROJECT_DIR"]?.trim() || process.cwd();
  const key = `${process.env["AGENTMEMORY_PROJECT_NAME"] ?? ""}\0${dir}`;
  let project = resolved.get(key);
  if (project === undefined) {
    project = resolveProject(dir);
    resolved.set(key, project);
  }
  return project;
}
