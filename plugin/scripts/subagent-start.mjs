#!/usr/bin/env node
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { captureObservation, isDrainChild, runDrainChild, withEventId } from "./_capture.mjs";
//#region src/hooks/_git-dir.ts
const GITDIR_LINE = /^gitdir:\s*(.+?)\s*$/m;
function findRepository(start) {
	let dir;
	try {
		dir = realpathSync(start);
	} catch {
		return;
	}
	const ceilings = ceilingDirectories();
	for (;;) {
		const found = repositoryAt(dir);
		if (found) return found;
		const parent = dirname(dir);
		if (parent === dir || ceilings.has(parent)) return void 0;
		dir = parent;
	}
}
function repositoryAt(top) {
	const dotGit = join(top, ".git");
	let gitDir;
	try {
		if (statSync(dotGit).isDirectory()) gitDir = dotGit;
		else {
			const target = GITDIR_LINE.exec(readFileSync(dotGit, "utf8"))?.[1];
			if (!target) return void 0;
			gitDir = resolve(top, target);
		}
	} catch {
		return;
	}
	return {
		top,
		gitDir,
		commonDir: commonDirOf(gitDir)
	};
}
function commonDirOf(gitDir) {
	try {
		return resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim());
	} catch {
		return gitDir;
	}
}
function ceilingDirectories() {
	const raw = process.env["GIT_CEILING_DIRECTORIES"] ?? "";
	return new Set(raw.split(delimiter).filter(Boolean).map((p) => resolve(p)));
}
//#endregion
//#region src/hooks/_project-remote.ts
const PREFERRED_REMOTE = "origin";
const REMOTE_SECTION = /^\s*\[\s*remote\s+"([^"]+)"\s*\]/i;
const ANY_SECTION = /^\s*\[/;
const URL_ENTRY = /^\s*url\s*=\s*(.+?)\s*$/i;
const MAX_NAME_LENGTH = 200;
function repoNameFromRemote(url) {
	let path = url.trim();
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) try {
		path = new URL(path).pathname;
	} catch {
		return;
	}
	const name = (path.replace(/[\\/]+$/, "").split(/[\\/:]/).pop() ?? "").replace(/\.git$/i, "").trim();
	return name && name.length <= MAX_NAME_LENGTH ? name : void 0;
}
function remoteRepoNameFromConfig(config) {
	const remotes = [];
	let section;
	for (const line of config.split(/\r?\n/)) {
		const header = REMOTE_SECTION.exec(line);
		if (header || ANY_SECTION.test(line)) {
			section = header?.[1];
			continue;
		}
		const entry = section === void 0 ? null : URL_ENTRY.exec(line);
		if (entry && !remotes.some((r) => r.name === section)) remotes.push({
			name: section,
			url: entry[1].replace(/^"(.*)"$/, "$1")
		});
	}
	const chosen = remotes.find((r) => r.name === PREFERRED_REMOTE) ?? remotes[0];
	return chosen ? repoNameFromRemote(chosen.url) : void 0;
}
function remoteRepoName(commonGitDir) {
	try {
		return remoteRepoNameFromConfig(readFileSync(join(commonGitDir, "config"), "utf8"));
	} catch {
		return;
	}
}
//#endregion
//#region src/hooks/_project.ts
function resolveProject(cwd) {
	const explicit = process.env["AGENTMEMORY_PROJECT_NAME"];
	if (explicit && explicit.trim()) return explicit.trim();
	const dir = cwd && cwd.trim() ? cwd : process.cwd();
	const repo = findRepository(dir);
	if (!repo) return basename(dir);
	return remoteRepoName(repo.commonDir) ?? basename(repositoryRoot(repo));
}
function repositoryRoot({ top, gitDir, commonDir }) {
	if (gitDir === commonDir || basename(commonDir) !== ".git") return top;
	return dirname(commonDir);
}
function hookCwd(data) {
	if (!data || typeof data !== "object") return void 0;
	if (typeof data.cwd === "string" && data.cwd.trim()) return data.cwd;
	const roots = data.workspace_roots;
	if (Array.isArray(roots)) {
		for (const root of roots) if (typeof root === "string" && root.trim()) return root;
	}
	const projectDir = process.env["DEVIN_PROJECT_DIR"] || process.env["CLAUDE_PROJECT_DIR"];
	if (projectDir && projectDir.trim()) return projectDir;
}
//#endregion
//#region src/hooks/subagent-start.ts
function isSdkChildContext(payload) {
	if (process.env["AGENTMEMORY_SDK_CHILD"] === "1") return true;
	if (!payload || typeof payload !== "object") return false;
	return payload.entrypoint === "sdk-ts";
}
const OBSERVE_TIMEOUT_MS = 800;
const EXIT_CAP_MS = 1300;
async function main() {
	if (isDrainChild()) return runDrainChild();
	let input = "";
	for await (const chunk of process.stdin) input += chunk;
	let data;
	try {
		data = JSON.parse(input);
	} catch {
		return;
	}
	if (!data || typeof data !== "object") return;
	if (isSdkChildContext(data)) return;
	const sessionId = data.session_id || data.sessionId || data.conversation_id || "unknown";
	const agentId = data.agent_id || data.agentName;
	const agentType = data.agent_type || data.agentDisplayName || data.agentName;
	const cwd = hookCwd(data) || process.cwd();
	captureObservation(withEventId({
		hookType: "subagent_start",
		sessionId,
		project: resolveProject(cwd),
		cwd,
		timestamp: (/* @__PURE__ */ new Date()).toISOString(),
		data: {
			agent_id: agentId,
			agent_type: agentType
		}
	}, {}, void 0, { stable: Boolean(data.agent_id) }), OBSERVE_TIMEOUT_MS);
	setTimeout(() => process.exit(0), EXIT_CAP_MS).unref();
}
main().catch(() => process.exit(0));
//#endregion
export {};

//# sourceMappingURL=subagent-start.mjs.map