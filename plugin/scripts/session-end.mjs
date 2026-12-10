#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createReadStream, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { REST_URL, authHeaders, captureObservation, isDrainChild, runDrainChild, transportBlocked, withEventId } from "./_capture.mjs";
//#region src/functions/privacy.ts
const PRIVATE_TAG_TOKEN_RE = /<private(?=\s|>)[^>]*>|<\/private\s*>/gi;
function redactPrivateBlocks(input) {
	const tokens = new RegExp(PRIVATE_TAG_TOKEN_RE.source, PRIVATE_TAG_TOKEN_RE.flags);
	let out = "";
	let cursor = 0;
	let depth = 0;
	for (let match = tokens.exec(input); match; match = tokens.exec(input)) {
		const closing = match[0].startsWith("</");
		if (depth === 0) {
			if (closing) continue;
			out += input.slice(cursor, match.index);
			depth = 1;
		} else if (closing) {
			depth -= 1;
			if (depth === 0) {
				out += "[REDACTED]";
				cursor = match.index + match[0].length;
			}
		} else depth += 1;
	}
	if (depth > 0) return `${out}[REDACTED]`;
	return out + input.slice(cursor);
}
const SECRET_PATTERN_SOURCES = [
	/(?:api[_-]?key|secret|token|password|credential|auth)[\s]*[=:]\s*["']?[A-Za-z0-9_\-/.+]{20,}["']?/gi,
	/Bearer\s+[A-Za-z0-9._\-+/=]{20,}/gi,
	/(?<![\p{L}\p{N}\p{M}_])sk-proj-[A-Za-z0-9\-_]{20,}/gu,
	/(?<![\p{L}\p{N}\p{M}_])(?:sk|pk|rk|ak)-[A-Za-z0-9][A-Za-z0-9\-_]{19,}/gu,
	/(?<![\p{L}\p{N}\p{M}_])sk-ant-[A-Za-z0-9\-_]{20,}/gu,
	/gh[pus]_[A-Za-z0-9]{36,}/g,
	/github_pat_[A-Za-z0-9_]{22,}/g,
	/xoxb-[A-Za-z0-9\-]+/g,
	/AKIA[0-9A-Z]{16}/g,
	/AIza[A-Za-z0-9\-_]{35}/g,
	/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
	/npm_[A-Za-z0-9]{36}/g,
	/glpat-[A-Za-z0-9\-_]{20,}/g,
	/dop_v1_[A-Za-z0-9]{64}/g
];
const PRIVATE_KEY_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
const URL_CREDENTIALS_RE = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#@:"'<>]*:[^\s/?#@"'<>]+@/gi;
function stripPrivateData(input) {
	return stripSecrets(redactPrivateBlocks(input));
}
function stripSecrets(input) {
	let result = input.replace(new RegExp(PRIVATE_KEY_BLOCK_RE.source, PRIVATE_KEY_BLOCK_RE.flags), "[REDACTED_SECRET]");
	result = result.replace(new RegExp(URL_CREDENTIALS_RE.source, URL_CREDENTIALS_RE.flags), "$1[REDACTED_SECRET]@");
	for (const source of SECRET_PATTERN_SOURCES) {
		const pattern = new RegExp(source.source, source.flags);
		result = result.replace(pattern, "[REDACTED_SECRET]");
	}
	return result;
}
//#endregion
//#region src/hooks/_capture-filter.ts
function cut(value, max) {
	if (value.length <= max) return value;
	const end = /[\uD800-\uDBFF]/.test(value[max - 1] ?? "") ? max - 1 : max;
	return value.slice(0, end);
}
function truncateText(value, max) {
	if (value.length <= max) return value;
	return cut(stripPrivateData(value), max);
}
//#endregion
//#region src/hooks/_transcript.ts
function turnTexts(content) {
	if (typeof content === "string") return [content];
	if (!Array.isArray(content)) return [];
	const texts = [];
	for (const block of content) if (block?.type === "text" && typeof block.text === "string") texts.push(block.text);
	return texts;
}
//#endregion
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
//#region src/hooks/session-end.ts
function isSdkChildContext(payload) {
	if (process.env["AGENTMEMORY_SDK_CHILD"] === "1") return true;
	if (!payload || typeof payload !== "object") return false;
	return payload.entrypoint === "sdk-ts";
}
const HARNESS_TEXT = /^(?:<(?:command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|bash-input|bash-stdout|bash-stderr|task-notification|system-reminder|ci-monitor-event|cross-session-message|scheduled-task)(?=[\s>])|\[Request interrupted)/;
function isUserTurn(msg) {
	if (msg.isSidechain || msg.isMeta || msg.isCompactSummary) return false;
	return msg.role === "user" || msg.type === "user" || msg.message?.role === "user";
}
function promptText(raw, unwrap) {
	const m = unwrap ? raw.match(/<user_query>\n?([\s\S]*?)\n?<\/user_query>/) : null;
	const text = (m ? m[1] : raw).trim();
	return HARNESS_TEXT.test(text) ? "" : text;
}
const MAX_BACKFILL_PROMPTS = 50;
function linePrompts(line, limit) {
	if (!line.trim()) return [];
	let parsed;
	try {
		parsed = JSON.parse(line);
	} catch {
		return [];
	}
	if (!parsed || typeof parsed !== "object") return [];
	const msg = parsed;
	if (msg.type === "USER_INPUT" && msg.source === "USER_EXPLICIT" && typeof msg.content === "string") {
		const match = msg.content.match(/<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/);
		const text = (match ? match[1] : msg.content).trim();
		return text ? [{ prompt: truncateText(text, 8e3) }] : [];
	}
	if (!isUserTurn(msg)) return [];
	const promptId = typeof msg.promptId === "string" ? msg.promptId : void 0;
	const texts = turnTexts(msg.message?.content).map((text) => promptText(text, !promptId)).filter(Boolean);
	const timestamp = typeof msg.timestamp === "string" ? msg.timestamp : void 0;
	return (promptId ? [texts.join("\n\n")].filter(Boolean) : texts).slice(0, limit).map((text) => ({
		prompt: truncateText(text, 8e3),
		promptId,
		fullText: text,
		truncated: text.length > 8e3 && stripPrivateData(text).length > 8e3,
		timestamp
	}));
}
function decodeRecord(parts) {
	const text = Buffer.concat(parts).toString("utf8");
	return text.endsWith("\r") ? text.slice(0, -1) : text;
}
async function* jsonlRecords(path) {
	const stream = createReadStream(path);
	let parts = [];
	try {
		for await (const chunk of stream) {
			let start = 0;
			for (let end = chunk.indexOf(10); end !== -1; end = chunk.indexOf(10, start)) {
				parts.push(chunk.subarray(start, end));
				yield decodeRecord(parts);
				parts = [];
				start = end + 1;
			}
			if (start < chunk.length) parts.push(chunk.subarray(start));
		}
		if (parts.length > 0) yield decodeRecord(parts);
	} finally {
		stream.destroy();
	}
}
async function extractTranscriptPrompts(data) {
	const path = data.transcript_path;
	if (typeof path !== "string" || !path.endsWith(".jsonl")) return [];
	const prompts = [];
	try {
		for await (const record of jsonlRecords(path)) {
			prompts.push(...linePrompts(record, MAX_BACKFILL_PROMPTS - prompts.length));
			if (prompts.length >= MAX_BACKFILL_PROMPTS) break;
		}
	} catch {
		return [];
	}
	return prompts;
}
const WORKER_ENV = "AGENTMEMORY_SESSION_END_WORKER";
function handOff(input) {
	if (process.env[WORKER_ENV] === "1" || !process.argv[1]) return Promise.resolve(false);
	return new Promise((resolve) => {
		try {
			const child = spawn(process.execPath, [process.argv[1]], {
				detached: true,
				stdio: [
					"pipe",
					"ignore",
					"ignore"
				],
				windowsHide: true,
				env: {
					...process.env,
					[WORKER_ENV]: "1"
				}
			});
			child.on("error", () => resolve(false));
			child.stdin.on("error", () => resolve(false));
			child.once("spawn", () => {
				child.stdin.end(input, () => {
					child.unref();
					resolve(true);
				});
			});
		} catch {
			resolve(false);
		}
	});
}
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
	if (data.hook_event_name === "SessionEnd" && await handOff(input)) return;
	const sessionId = data.session_id || data.sessionId || data.conversation_id || "unknown";
	const transcriptPrompts = await extractTranscriptPrompts(data);
	if (transcriptPrompts.length > 0) {
		const cwd = hookCwd(data) || process.cwd();
		const project = resolveProject(cwd);
		const timestamp = (/* @__PURE__ */ new Date()).toISOString();
		await Promise.allSettled(transcriptPrompts.map(({ prompt, promptId, fullText, truncated, timestamp: at }, index) => captureObservation(withEventId({
			hookType: "prompt_submit",
			sessionId,
			project,
			cwd,
			timestamp: at ?? timestamp,
			data: {
				prompt,
				backfill: true,
				...promptId ? {
					prompt_id: promptId,
					...truncated ? { prompt_truncated: true } : {}
				} : {}
			}
		}, promptId ? {
			prompt_id: promptId,
			prompt: fullText
		} : {}, {
			source: "transcript",
			transcript: data.transcript_path,
			index,
			prompt
		}, { stable: true }), 3e3)));
	}
	if (transportBlocked()) {
		setTimeout(() => process.exit(0), 1500).unref();
		return;
	}
	fetch(`${REST_URL}/agentmemory/session/end`, {
		method: "POST",
		headers: authHeaders(),
		body: JSON.stringify({
			sessionId,
			final: true
		}),
		signal: AbortSignal.timeout(3e4)
	}).catch(() => {});
	if (process.env["CLAUDE_MEMORY_BRIDGE"] === "true") fetch(`${REST_URL}/agentmemory/claude-bridge/sync`, {
		method: "POST",
		headers: authHeaders(),
		signal: AbortSignal.timeout(3e4)
	}).catch(() => {});
	setTimeout(() => process.exit(0), 1500).unref();
}
main().catch(() => process.exit(0));
//#endregion
export {};

//# sourceMappingURL=session-end.mjs.map