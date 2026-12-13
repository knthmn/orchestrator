import {
  BACKGROUND_CONTEXT,
  type Context,
} from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { and, eq, inArray } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import { integrationCommandGrantTable } from "@/server/database/integration.schema";
import { mintGithubCommandToken } from "@/server/integrations/githubApp";
import { publicFetch } from "@/server/triggers/hosts";

import {
  commandInvocation,
  type CommandKind,
  type CommandRequest,
} from "./integrationCommandArgs";

const OUTPUT_LIMIT = 50_000;

export type CommandDeps = Pick<
  Cradle,
  "database" | "integrations" | "agents" | "secretCipher" | "logger"
>;
export function integrationCredentialContext(id: string) {
  return `${id}:credential`;
}

export async function runIntegrationCommand(
  deps: CommandDeps,
  agentId: string | undefined,
  kind: CommandKind,
  input: CommandRequest,
  env: ExecutionEnv | undefined,
  context: Context,
): Promise<Result<string, string>> {
  let connectionId: string | undefined;
  let scopeId: string | undefined;
  let operation = "unknown";
  function audit(outcome: string) {
    deps.logger.info(
      {
        actorId: agentId,
        scopeId,
        integrationId: connectionId,
        kind,
        mode: "command",
        operation,
        outcome,
      },
      "Integration command request",
    );
  }
  function denied(message: string) {
    audit("denied");
    return err(message);
  }
  async function current() {
    if (!agentId) return;
    const agent = await deps.agents.get(agentId);
    if (agent.isErr() || agent.value.archivedAt !== null) return;
    const { connection, ancestors } =
      await deps.integrations.resolveWithAncestors(agent.value, kind);
    scopeId = agent.value.scopeId;
    connectionId = connection?.id;
    if (!connection) return;
    const [grant] = await deps.database
      .select({ scopeId: integrationCommandGrantTable.scopeId })
      .from(integrationCommandGrantTable)
      .where(
        and(
          inArray(integrationCommandGrantTable.scopeId, ancestors),
          eq(integrationCommandGrantTable.integrationId, connection.id),
        ),
      )
      .limit(1);
    return { connection, granted: grant !== undefined, scopeId };
  }
  try {
    const command = commandInvocation(kind, input);
    operation =
      command?.operation ??
      (Object.keys(input).length === 0 ? "inspect" : "unsupported");
    const access = await current();
    if (!access) return denied("No active desk connection is available.");
    const { connection } = access;
    if (Object.keys(input).length === 0) {
      audit("inspected");
      return ok(
        JSON.stringify({
          connectionId: connection.id,
          name: connection.name,
          commandAccess: access.granted,
        }),
      );
    }
    if (!access.granted || input.connectionId !== connection.id)
      return denied(
        "Command access requires a grant for the effective connection on your scope or one of its ancestors.",
      );
    if (!command || !env)
      return denied("Unsupported command or unavailable machine.");
    if (
      connection.authMode === "github_app" &&
      command.operation === "api" &&
      input.permission !== command.permission
    )
      return denied(
        "Specify the matching repository permission for this API operation.",
      );
    if (!connection.credentialCiphertext)
      return denied("The connection has no credential.");
    const home = await env.createTempDir("connection-", context);
    if (!home.ok) return denied("Could not isolate client configuration.");
    try {
      const unchanged = async () => {
        const now = await current();
        return (
          now?.granted === true &&
          now.scopeId === access.scopeId &&
          now.connection.id === connection.id &&
          now.connection.authMode === connection.authMode &&
          now.connection.credentialCiphertext ===
            connection.credentialCiphertext
        );
      };
      if (!(await unchanged()))
        return denied("Command access changed. Request access again.");
      const credential =
        connection.authMode === "github_app"
          ? kind === "github" && command.permission && input.repository
            ? await mintGithubCommandToken(
                deps.secretCipher.decrypt(
                  connection.credentialCiphertext,
                  integrationCredentialContext(connection.id),
                ),
                deps.integrations.fetch ?? publicFetch,
                input.repository,
                command.permission,
                unchanged,
              )
            : err("Unsupported authentication mode.")
          : (await deps.integrations.credential(connection)).map(
              (value) => value.token,
            );
      if (credential.isErr() || !credential.value.trim())
        return denied("No usable command credential is available.");
      if (!(await unchanged()))
        return denied("Command access changed. Request access again.");
      audit("allowed");
      let output = "";
      let truncated = false;
      const result = await env.exec(
        command.argv,
        {
          cwd: home.value,
          inheritEnv: false,
          timeout: 60,
          env: {
            PATH: "/usr/local/bin:/usr/bin:/bin",
            HOME: home.value,
            ...(kind === "github"
              ? {
                  GH_TOKEN: credential.value,
                  GH_PROMPT_DISABLED: "1",
                  GH_HOST: "github.com",
                  GH_NO_UPDATE_NOTIFIER: "1",
                }
              : { NOTION_API_TOKEN: credential.value, NOTION_KEYRING: "0" }),
          },
          onOutput: (chunk) => {
            const room = OUTPUT_LIMIT - output.length;
            if (chunk.length > room) truncated = true;
            output += chunk.slice(0, room);
          },
        },
        context,
      );
      audit(result.ok && result.value.exitCode === 0 ? "succeeded" : "failed");
      if (!result.ok)
        return err(
          "The integration client could not run. Check it is installed in your machine.",
        );
      const visibleOutput = truncated
        ? `Output truncated at 50,000 characters. The output below is incomplete.\n${output}`
        : output;
      return result.value.exitCode === 0
        ? ok(visibleOutput)
        : err(
            `Client exited with status ${String(result.value.exitCode)}.\n${visibleOutput}`,
          );
    } finally {
      await env.remove(
        home.value,
        { recursive: true, force: true },
        BACKGROUND_CONTEXT,
      );
    }
  } catch {
    audit("failed");
    return err("The integration command could not be completed.");
  }
}
