import { join } from "node:path";

import type { Provider } from "@earendil-works/pi-ai";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { ClaudeCatalog } from "@/server/models/claudeCatalog";
import { claudeCodeProvider as vendoredClaudeCodeProvider } from "@/server/vendor/pi-claude-code/factory";
import type { API_ID } from "@/server/vendor/pi-claude-code/model-catalog";

export type ClaudeCodeRuntime = {
  command: string;
  configRoot: string;
};

const HINTS = {
  install:
    "Claude Code is not installed on the server. Install it, or set CLAUDE_PATH to the claude program.",
  login: "The connection has no usable sign-in. Sign in again in Settings.",
};

export function claudeConfigDir(
  runtime: ClaudeCodeRuntime,
  id: ModelConnectionId,
): string {
  return join(runtime.configRoot, id);
}

export function claudeCodeProvider(
  id: ModelConnectionId,
  name: string,
  runtime: ClaudeCodeRuntime,
  catalog?: Pick<ClaudeCatalog, "models" | "routes">,
): Provider<typeof API_ID> {
  return vendoredClaudeCodeProvider({
    id,
    name,
    command: runtime.command,
    configDir: claudeConfigDir(runtime, id),
    hints: HINTS,
    catalog,
  });
}
