#!/usr/bin/env node
import { execSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { captureObservation, isDrainChild, runDrainChild, withEventId } from "./_capture.mjs";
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
	try {
		const [top, gitDir, commonDir] = execSync("git rev-parse --show-toplevel --git-dir --git-common-dir", {
			cwd: dir,
			stdio: [
				"ignore",
				"pipe",
				"ignore"
			],
			timeout: 500
		}).toString().trim().split(/\r?\n/);
		if (!top) return basename(dir);
		return (commonDir ? remoteRepoName(resolve(realpathSync(dir), commonDir)) : void 0) ?? basename(repositoryRoot(dir, top, gitDir, commonDir));
	} catch {}
	return basename(dir);
}
function repositoryRoot(dir, top, gitDir, commonDir) {
	if (!gitDir || !commonDir) return top;
	const physical = realpathSync(dir);
	const common = resolve(physical, commonDir);
	if (resolve(physical, gitDir) === common || basename(common) !== ".git") return top;
	return dirname(common);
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
//#region src/hooks/notification.ts
function isSdkChildContext(payload) {
	if (process.env["AGENTMEMORY_SDK_CHILD"] === "1") return true;
	if (!payload || typeof payload !== "object") return false;
	return payload.entrypoint === "sdk-ts";
}
const OBSERVE_TIMEOUT_MS = 2e3;
const EXIT_CAP_MS = 2500;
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
	const notificationType = data.notification_type ?? data.notificationType;
	if (notificationType !== "permission_prompt") return;
	const rawSessionId = [
		data.session_id,
		data.sessionId,
		data.conversation_id
	].find((v) => typeof v === "string" && v.length > 0);
	const sessionId = typeof rawSessionId === "string" ? rawSessionId : "unknown";
	const cwd = hookCwd(data) || process.cwd();
	const promptId = [data.prompt_id, data.promptId].find((v) => typeof v === "string" && v.length > 0);
	const body = {
		hookType: "notification",
		sessionId,
		project: resolveProject(cwd),
		cwd,
		timestamp: (/* @__PURE__ */ new Date()).toISOString(),
		data: {
			notification_type: notificationType,
			title: data.title,
			message: data.message
		}
	};
	captureObservation(withEventId(body, {}, {
		...body.data,
		prompt_id: promptId,
		agent_id: data.agent_id
	}, { stable: promptId !== void 0 }), OBSERVE_TIMEOUT_MS);
	setTimeout(() => process.exit(0), EXIT_CAP_MS).unref();
}
main().catch(() => process.exit(0));
//#endregion
export {};

//# sourceMappingURL=notification.mjs.map