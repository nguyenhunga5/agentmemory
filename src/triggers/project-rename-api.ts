import type { IIIClient } from "iii-sdk";
import type { HttpRequest } from "@iii-dev/helpers/http";
import type { StateKV } from "../state/kv.js";
import { checkAuth } from "./api.js";
import { ProjectRenameError, renameProject, type ProjectRenameInput } from "../functions/project-rename.js";

// Rewrites stored data, so it refuses to run on a server without a secret.
export function registerProjectRenameApi(sdk: IIIClient, kv: StateKV, secret?: string): void {
  sdk.registerFunction("api::project-rename", async (req: HttpRequest<ProjectRenameInput>) => {
    if (!secret) return { status_code: 503, body: { error: "project rename requires AGENTMEMORY_SECRET" } };
    const rejected = checkAuth(req, secret);
    if (rejected) return rejected;
    try {
      return { status_code: 200, body: await renameProject(kv, req.body as ProjectRenameInput) };
    } catch (error) {
      if (error instanceof ProjectRenameError) return { status_code: 400, body: { error: error.message } };
      throw error;
    }
  });
  sdk.registerTrigger({
    type: "http",
    function_id: "api::project-rename",
    config: { api_path: "/agentmemory/admin/project-rename", http_method: "POST" },
  });
}
