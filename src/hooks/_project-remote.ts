import { readFileSync } from "node:fs";
import { join } from "node:path";

const PREFERRED_REMOTE = "origin";
const REMOTE_SECTION = /^\s*\[\s*remote\s+"([^"]+)"\s*\]/i;
const ANY_SECTION = /^\s*\[/;
const URL_ENTRY = /^\s*url\s*=\s*(.+?)\s*$/i;
const MAX_NAME_LENGTH = 200;

// Only the repo name leaves this function: remote URLs may carry credentials.
export function repoNameFromRemote(url: string): string | undefined {
  let path = url.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return undefined;
    }
  }
  const last = path.replace(/[\\/]+$/, "").split(/[\\/:]/).pop() ?? "";
  const name = last.replace(/\.git$/i, "").trim();
  return name && name.length <= MAX_NAME_LENGTH ? name : undefined;
}

// Parse the config file instead of spawning git: this runs on every tool call.
export function remoteRepoNameFromConfig(config: string): string | undefined {
  const remotes: Array<{ name: string; url: string }> = [];
  let section: string | undefined;
  for (const line of config.split(/\r?\n/)) {
    const header = REMOTE_SECTION.exec(line);
    if (header || ANY_SECTION.test(line)) {
      section = header?.[1];
      continue;
    }
    const entry = section === undefined ? null : URL_ENTRY.exec(line);
    if (entry && !remotes.some((r) => r.name === section)) {
      remotes.push({ name: section!, url: entry[1].replace(/^"(.*)"$/, "$1") });
    }
  }
  const chosen = remotes.find((r) => r.name === PREFERRED_REMOTE) ?? remotes[0];
  return chosen ? repoNameFromRemote(chosen.url) : undefined;
}

// Same remote, same name on every machine, whatever the checkout folder is called.
export function remoteRepoName(commonGitDir: string): string | undefined {
  try {
    return remoteRepoNameFromConfig(readFileSync(join(commonGitDir, "config"), "utf8"));
  } catch {
    return undefined;
  }
}
