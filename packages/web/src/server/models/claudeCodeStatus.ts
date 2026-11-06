import { execFile } from "node:child_process";

import type { ClaudeCodeStatusDto } from "@/definitions/modelConnection.defn";
import {
  inheritedEnvironment,
  resolveClaudeExecutable,
} from "@/server/vendor/pi-claude-code/claude-cli";

const VERSION_TIMEOUT_MS = 10_000;

export async function claudeCodeStatus(
  command: string,
): Promise<ClaudeCodeStatusDto> {
  const env = { ...inheritedEnvironment(), PI_CLAUDE_CODE_COMMAND: command };
  const executable = await resolveClaudeExecutable(env);
  if (executable === undefined) return { found: false, version: null };
  const version = await new Promise<string | null>((resolve) => {
    execFile(
      executable,
      ["--version"],
      { env: inheritedEnvironment(), timeout: VERSION_TIMEOUT_MS },
      (error, stdout) => {
        resolve(error === null ? (stdout.trim().split(/\s/)[0] ?? null) : null);
      },
    );
  });
  return { found: version !== null, version };
}
