import { KV } from "../state/schema.js";
import type { StateKV } from "../state/kv.js";
import { logger } from "../logger.js";
import { resetLessonIndex } from "./lessons.js";

const MAX_PROJECT_LENGTH = 200;

// Stores whose records carry a `project` field that scoping filters on.
export const RENAMED_SCOPES: readonly string[] = [
  KV.sessions, KV.memories, KV.summaries, KV.lessons,
  KV.crystals, KV.actions, KV.insights, KV.sketches,
];

// Caches keyed by project name; dropped so they rebuild under the new name.
const KEYED_CACHES: readonly string[] = [KV.projectSessionsIndex, KV.profiles];

export interface ProjectRenameInput {
  from: string;
  to: string;
  dryRun?: boolean;
  undo?: boolean;
}

export interface ProjectRenameResult {
  from: string;
  to: string;
  dryRun: boolean;
  undo: boolean;
  counts: Record<string, number>;
}

export class ProjectRenameError extends Error {}

function projectName(value: unknown, field: string): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name || name.length > MAX_PROJECT_LENGTH) {
    throw new ProjectRenameError(`${field} must be a non-empty string of at most ${MAX_PROJECT_LENGTH} chars`);
  }
  return name;
}

// Moved records keep the old name here, so undo restores exactly them.
// Only `set` ops: the production sqlite store rejects any other update op.
const RENAMED_FROM = "projectRenamedFrom";

type Tagged = { project?: unknown; [RENAMED_FROM]?: unknown };

// Dry run unless dryRun is exactly false. Safe to repeat: records already moved are skipped.
export async function renameProject(kv: StateKV, input: ProjectRenameInput): Promise<ProjectRenameResult> {
  const from = projectName(input?.from, "from");
  const to = projectName(input?.to, "to");
  if (from === to) throw new ProjectRenameError("from and to must differ");
  const dryRun = input.dryRun !== false;
  const undo = input.undo === true;
  const matches = (r: Tagged | null) =>
    undo ? r?.project === to && r?.[RENAMED_FROM] === from : r?.project === from;
  const ops = undo
    ? [{ type: "set" as const, path: "project", value: from }, { type: "set" as const, path: RENAMED_FROM, value: null }]
    : [{ type: "set" as const, path: "project", value: to }, { type: "set" as const, path: RENAMED_FROM, value: from }];

  const counts: Record<string, number> = {};
  for (const scope of RENAMED_SCOPES) {
    counts[scope] = 0;
    for (const key of await kv.listKeys(scope)) {
      if (!matches(await kv.get<Tagged>(scope, key))) continue;
      counts[scope]++;
      if (!dryRun) await kv.update(scope, key, ops);
    }
  }
  if (!dryRun) {
    for (const scope of KEYED_CACHES) {
      await kv.delete(scope, from);
      await kv.delete(scope, to);
    }
    resetLessonIndex();
  }
  logger.info("Project rename", { from, to, dryRun, undo, counts });
  return { from, to, dryRun, undo, counts };
}
