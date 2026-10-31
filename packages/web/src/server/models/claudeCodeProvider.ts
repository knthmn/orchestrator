import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  createProvider,
  type Provider,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import { anthropicOAuth } from "@/server/models/anthropicSubscription";
import {
  API_ID,
  CLAUDE_CODE_MODELS,
} from "@/server/vendor/pi-claude-code/model-catalog";
import { streamClaudeCode } from "@/server/vendor/pi-claude-code/stream";

export type ClaudeCodeRuntime = {
  command: string;
  configRoot: string;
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
): Provider<typeof API_ID> {
  const oauth = anthropicOAuth();
  const configDir = claudeConfigDir(runtime, id);
  const workDir = join(configDir, "workspace");

  const stream = (
    model: Parameters<typeof streamClaudeCode>[0],
    context: Parameters<typeof streamClaudeCode>[1],
    options?: SimpleStreamOptions,
  ) => {
    mkdirSync(workDir, { recursive: true, mode: 0o700 });
    return streamClaudeCode(model, context, {
      ...options,
      env: {
        ...(options?.apiKey === undefined
          ? {}
          : { CLAUDE_CODE_OAUTH_TOKEN: options.apiKey }),
        PI_CLAUDE_CODE_CONFIG_DIR: configDir,
        PI_CLAUDE_CODE_CWD: workDir,
        PI_CLAUDE_CODE_COMMAND: runtime.command,
      },
    });
  };

  return createProvider({
    id,
    name,
    auth: { oauth },
    models: CLAUDE_CODE_MODELS.map((model) => ({ ...model, provider: id })),
    api: { stream, streamSimple: stream },
  });
}
