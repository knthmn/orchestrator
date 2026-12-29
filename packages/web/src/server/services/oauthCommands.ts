import { posix } from "node:path";

import {
  BACKGROUND_CONTEXT,
  type Context,
} from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import {
  COMMAND_PATH,
  INTEGRATIONS_BIN_PATH,
} from "@/server/integrations/clis";
import { OAUTH_KIND } from "@/server/integrations/oauthKind";
import { MachineWaitError } from "@/server/machines/MachineCapacity";

import { chooseConnection, DISCOVERY_NOTE } from "./connectionChoice";
import { redactedCommandOutput } from "./integrationCommandOutput";

export type OAuthCommandRequest = {
  connection?: string;
  command?: string;
  args?: string[];
  cwd?: string;
};

export type OAuthCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

type Deps = Pick<
  Cradle,
  "database" | "integrations" | "agents" | "oauth" | "logger" | "runner"
>;

const COMMAND_DIRS = [
  INTEGRATIONS_BIN_PATH,
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
];
const MIN_TOKEN_LIFETIME_MS = 5 * 60_000;

export function oauthCommandPath(command: string): string | undefined {
  if (
    command.length > 4096 ||
    command.includes("\0") ||
    !posix.isAbsolute(command) ||
    posix.normalize(command) !== command
  )
    return;
  return COMMAND_DIRS.includes(posix.dirname(command)) ? command : undefined;
}

export async function runOAuthCommand(
  deps: Deps,
  agentId: string | undefined,
  input: OAuthCommandRequest,
  env: ExecutionEnv | undefined,
  context: Context,
): Promise<Result<string | OAuthCommandResult, string>> {
  let scopeId: string | undefined;
  function audit(outcome: string, integrationId?: string) {
    deps.logger.info(
      {
        actorId: agentId,
        scopeId,
        integrationId,
        kind: "oauth",
        mode: "command",
        outcome,
      },
      "Integration command request",
    );
  }
  async function reachable() {
    if (!agentId) return;
    const agent = await deps.agents.get(agentId);
    if (agent.isErr() || agent.value.archivedAt !== null) return;
    scopeId = agent.value.scopeId;
    const connections = await deps.integrations.eligibleConnections(
      agent.value,
      OAUTH_KIND,
      "native",
    );
    const granted = new Set(
      (
        await deps.integrations.eligibleConnections(
          agent.value,
          OAUTH_KIND,
          "command",
        )
      ).map((row) => row.id),
    );
    return connections.map((row) => ({
      id: row.id,
      name: row.name,
      commandAccess: granted.has(row.id),
    }));
  }
  try {
    const connections = await reachable();
    if (!connections) {
      audit("denied");
      return err("No active desk connection is available.");
    }
    if (Object.keys(input).length === 0) {
      audit("inspected");
      if (connections.length === 0)
        return ok(
          "No account connection is granted to you or your scope. Use list_connections to see the connections you can use, and ask the user to grant one.",
        );
      const accounts = await deps.oauth.accounts(
        connections.map((row) => row.id),
      );
      return ok(
        `${JSON.stringify(
          connections.map((row) => ({
            connection: row.name,
            id: row.id,
            provider: accounts.get(row.id)?.provider ?? "generic",
            commandAccess: row.commandAccess,
            reconnectRequired:
              accounts.get(row.id)?.reconnectRequiredAt != null,
            grantedScopes: accounts.get(row.id)?.grantedScopes ?? [],
          })),
        )}\n${DISCOVERY_NOTE}`,
      );
    }
    const chosen = chooseConnection(
      connections.filter((row) => row.commandAccess),
      input.connection,
      "OAuth account",
      connections,
    );
    if (chosen.isErr()) {
      audit("denied");
      return err(chosen.error);
    }
    const connection = chosen.value;
    const command =
      input.command === undefined ? undefined : oauthCommandPath(input.command);
    const args = input.args ?? [];
    if (
      command === undefined ||
      args.length > 256 ||
      args.some((arg) => arg.includes("\0") || arg.length > 32768) ||
      (input.cwd !== undefined &&
        (!posix.isAbsolute(input.cwd) || input.cwd.includes("\0")))
    ) {
      audit("denied", connection.id);
      return err(
        `Give command as an absolute path in ${INTEGRATIONS_BIN_PATH}, /usr/local/bin, /usr/bin or /bin, with literal args.`,
      );
    }
    if (!env) return err("Your machine is not available.");
    const origins = await deps.oauth.resourceOrigins(connection.id);
    if (origins.length === 0) {
      audit("denied", connection.id);
      return err(
        "The OAuth app of this connection lists no resource origins, so commands cannot use its token. An administrator must add them in Settings > Integrations > OAuth apps.",
      );
    }
    const token = await deps.oauth.accessToken(connection.id);
    if (token.isErr()) {
      audit("failed", connection.id);
      return err(token.error);
    }
    if (
      token.value.expiresAt !== null &&
      token.value.expiresAt.getTime() - Date.now() < MIN_TOKEN_LIFETIME_MS
    ) {
      audit("failed", connection.id);
      return err(
        "The provider issues access tokens that last less than 5 minutes, which is too short for commands.",
      );
    }
    const again = await reachable();
    if (!again?.some((row) => row.id === connection.id && row.commandAccess)) {
      audit("denied", connection.id);
      return err("Command access changed. Request access again.");
    }
    const home = await env.createTempDir("connection-", context);
    if (!home.ok)
      return err(
        home.error.cause instanceof MachineWaitError
          ? home.error.message
          : "Could not isolate client configuration.",
      );
    const issued = deps.runner.placeholders.issue(env.id, {
      agentId: agentId ?? "",
      connectionId: connection.id,
      token: token.value.token,
      hosts: origins.map((origin) => new URL(origin).hostname),
      headers: ["authorization"],
      allowed: async () =>
        (await reachable())?.some(
          (row) => row.id === connection.id && row.commandAccess,
        ) === true,
    });
    try {
      audit("allowed", connection.id);
      const streams = {
        stdout: redactedCommandOutput([token.value.token]),
        stderr: redactedCommandOutput([token.value.token]),
      };
      const result = await env.exec(
        [command, ...args],
        {
          cwd: input.cwd ?? env.cwd,
          inheritEnv: false,
          timeout: 60,
          env: {
            PATH: COMMAND_PATH,
            HOME: home.value,
            OAUTH_ACCESS_TOKEN: issued.value,
          },
          onOutput: (chunk, _ctx, info) => {
            streams[info.stream].push(chunk);
          },
        },
        context,
      );
      audit(
        result.ok && result.value.exitCode === 0 ? "succeeded" : "failed",
        connection.id,
      );
      if (!result.ok && result.error.cause instanceof MachineWaitError)
        return err(result.error.message);
      if (!result.ok)
        return err(
          result.error.code === "timeout"
            ? "The command timed out. A write may have reached the provider. Check the remote state before retrying."
            : "The command could not run. Check it is installed in your machine.",
        );
      return ok({
        exitCode: result.value.exitCode,
        stdout: streams.stdout.finish(),
        stderr: streams.stderr.finish(),
      });
    } finally {
      issued.release();
      await env.remove(
        home.value,
        { recursive: true, force: true },
        BACKGROUND_CONTEXT,
      );
    }
  } catch {
    audit("failed");
    return err("The command could not be completed.");
  }
}
