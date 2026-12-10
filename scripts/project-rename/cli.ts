// Usage: tsx scripts/project-rename/cli.ts plan <out.json> [--sessions sessions.json]
//        tsx scripts/project-rename/cli.ts apply <plan.json> [--yes] [--undo]   (dry run without --yes)
import { readFileSync, writeFileSync } from "node:fs";
import { hookAuthHeaders, reportBlockedTransport, resolveHookEndpoint } from "../../src/hooks/_endpoint.js";
import { resolveProject } from "../../src/hooks/_project.js";
import { checkoutForCwd, planRenames, type RenamePlan, type SessionPlace } from "./plan.js";

const PAGE_SIZE = 100;
const MAX_PAGES = 1000;

async function api(path: string, init?: RequestInit): Promise<any> {
  const endpoint = resolveHookEndpoint();
  if (reportBlockedTransport(endpoint)) process.exit(1);
  const res = await fetch(`${endpoint.url.replace(/\/$/, "")}${path}`, { ...init, headers: hookAuthHeaders(endpoint) });
  if (!res.ok) throw new Error(`${init?.method ?? "GET"} ${path} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchSessions(): Promise<SessionPlace[]> {
  const sessions: SessionPlace[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), ...(cursor ? { cursor } : {}) });
    const body = await api(`/agentmemory/sessions?${query}`);
    for (const s of body.sessions ?? []) sessions.push({ project: s.project, cwd: s.cwd });
    cursor = body.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return sessions;
}

async function plan(out: string, sessionsFile?: string): Promise<void> {
  delete process.env["AGENTMEMORY_PROJECT_NAME"];
  const sessions: SessionPlace[] = sessionsFile
    ? JSON.parse(readFileSync(sessionsFile, "utf8"))
    : await fetchSessions();
  const result = planRenames(sessions, (cwd) => {
    const dir = checkoutForCwd(cwd);
    return dir ? resolveProject(dir) : undefined;
  });
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  for (const r of result.renames) console.log(`rename    ${r.from} -> ${r.to} (${r.sessions} sessions)`);
  for (const c of result.conflicts) console.log(`conflict  ${c.project}: ${c.targets.join(", ")}`);
  for (const u of result.unresolved) console.log(`unknown   ${u.project} (${u.sessions} sessions, no checkout here)`);
}

// One failed pair does not stop the rest; reruns are safe, so the summary is enough.
async function apply(planFile: string, yes: boolean, undo: boolean): Promise<void> {
  const { renames } = JSON.parse(readFileSync(planFile, "utf8")) as RenamePlan;
  const failed: string[] = [];
  for (const { from, to } of renames) {
    const pair = undo ? `${to} -> ${from}` : `${from} -> ${to}`;
    try {
      const result = await api("/agentmemory/admin/project-rename", {
        method: "POST",
        body: JSON.stringify({ from, to, undo, dryRun: !yes }),
      });
      console.log(`${yes ? "moved" : "would move"} ${pair}`, JSON.stringify(result.counts));
    } catch (error) {
      failed.push(pair);
      console.error(`failed ${pair}: ${(error as Error).message}`);
    }
  }
  if (failed.length > 0) {
    console.error(`${failed.length} of ${renames.length} failed; rerun the same command.`);
    process.exit(1);
  }
}

const [command, file, ...rest] = process.argv.slice(2);
const flag = (name: string) => rest.indexOf(name);
if (command === "plan" && file) {
  const at = flag("--sessions");
  await plan(file, at >= 0 ? rest[at + 1] : undefined);
} else if (command === "apply" && file) {
  await apply(file, flag("--yes") >= 0, flag("--undo") >= 0);
} else {
  console.error("usage: cli.ts plan <out.json> [--sessions file] | apply <plan.json> [--yes] [--undo]");
  process.exit(2);
}
