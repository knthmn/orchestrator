import {
  BACKGROUND_CONTEXT,
  type Context,
} from "@earendil-works/chord/context";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { and, eq, inArray, or } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { Cradle } from "@/server/cradle";
import { integrationCommandGrantTable } from "@/server/database/integration.schema";
import { mintGithubCommandToken } from "@/server/integrations/githubApp";
import type { IntegrationRow } from "@/server/services/IntegrationService";
import { callTool } from "@/server/triggers/handlerSandbox";
import { publicFetch } from "@/server/triggers/hosts";

import { githubGitEnvironment } from "./githubGitEnvironment";
import {
  GITLAB_GIT_USERNAME,
  gitlabGitEnvironment,
  glabEnvironment,
} from "./gitlabGitEnvironment";
import {
  commandInvocation,
  type CommandKind,
  type CommandRequest,
} from "./integrationCommandArgs";
import {
  commandOutput,
  githubCommandOutput,
  gitTokenCommandOutput,
} from "./integrationCommandOutput";

export type GithubCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type CommandDeps = Pick<
  Cradle,
  | "database"
  | "integrations"
  | "integrationKinds"
  | "agents"
  | "secretCipher"
  | "secrets"
  | "logger"
>;
export function integrationCredentialContext(id: string) {
  return `${id}:credential`;
}

async function runRequest(
  deps: CommandDeps,
  command: { method: string; path: string; body: unknown },
  connection: IntegrationRow,
  guard: {
    unchanged: () => Promise<boolean>;
    audit: (outcome: string) => void;
    denied: (message: string) => Result<never, string>;
  },
): Promise<Result<string, string>> {
  const source = deps.integrationKinds.find(
    (item) => item.kind === connection.kind,
  )?.commandSource;
  if (source === undefined) return guard.denied("Unsupported command.");
  const credential = await deps.integrations.credential(connection);
  if (credential.isErr() || !credential.value.token.trim())
    return guard.denied("No usable command credential is available.");
  if (!(await guard.unchanged()))
    return guard.denied("Command access changed. Request access again.");
  guard.audit("allowed");
  const redact = (text: string) => deps.secrets.redactor.redact(text);
  const outcome = await callTool(
    source,
    command,
    {
      credential: credential.value.token,
      config: deps.integrations.configOf(connection),
      sender: { name: "" },
    },
    {
      allowedHosts: deps.integrations.allowedHosts(connection),
      redact,
      ...(deps.integrations.fetch === undefined
        ? {}
        : { fetch: deps.integrations.fetch }),
    },
  );
  if (outcome.type === "error") {
    guard.audit("failed");
    return err(redact(outcome.message));
  }
  guard.audit("succeeded");
  const output = commandOutput();
  output.push(redact(JSON.stringify(outcome.value.result ?? null, null, 2)));
  return ok(output.finish());
}

export async function runIntegrationCommand(
  deps: CommandDeps,
  agentId: string | undefined,
  client: CommandKind,
  input: CommandRequest,
  env: ExecutionEnv | undefined,
  context: Context,
): Promise<Result<string | GithubCommandResult, string>> {
  const kind =
    client === "notion" || client === "plane"
      ? client
      : client === "glab" || client === "gitlab_git"
        ? "gitlab"
        : "github";
  const service =
    kind === "gitlab"
      ? "GitLab"
      : kind === "github"
        ? "GitHub"
        : kind === "plane"
          ? "Plane"
          : "Notion";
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
          or(
            eq(integrationCommandGrantTable.scopeId, agent.value.scopeId),
            and(
              eq(integrationCommandGrantTable.includeDescendants, true),
              inArray(integrationCommandGrantTable.scopeId, ancestors),
            ),
          ),
          eq(integrationCommandGrantTable.integrationId, connection.id),
        ),
      )
      .limit(1);
    return { connection, granted: grant !== undefined, scopeId };
  }
  try {
    const command = commandInvocation(client, input);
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
    if (!command || (!env && command.operation !== "request"))
      return denied("Unsupported command or unavailable machine.");
    if (!connection.credentialCiphertext)
      return denied("The connection has no credential.");
    if (command.operation === "request")
      return await runRequest(deps, command, connection, {
        unchanged: async () => {
          const now = await current();
          return (
            now?.granted === true &&
            now.scopeId === access.scopeId &&
            now.connection.id === connection.id &&
            now.connection.credentialCiphertext ===
              connection.credentialCiphertext
          );
        },
        audit,
        denied,
      });
    if (!env) return denied("Unsupported command or unavailable machine.");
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
          ? "repository" in command
            ? await mintGithubCommandToken(
                deps.secretCipher.decrypt(
                  connection.credentialCiphertext,
                  integrationCredentialContext(connection.id),
                ),
                deps.integrations.fetch ?? publicFetch,
                command.repository,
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
      const notion = commandOutput();
      const output = () =>
        kind === "gitlab"
          ? gitTokenCommandOutput(credential.value, GITLAB_GIT_USERNAME)
          : githubCommandOutput(credential.value);
      const streams =
        client === "notion"
          ? undefined
          : {
              stdout: output(),
              stderr: output(),
            };
      const variables: Record<string, string> =
        "project" in command
          ? command.operation === "glab"
            ? glabEnvironment(credential.value, home.value, command.project)
            : gitlabGitEnvironment(credential.value)
          : "repository" in command
            ? {
                ...githubGitEnvironment(credential.value, command.repository),
                ...(command.operation === "gh"
                  ? {
                      GH_TOKEN: credential.value,
                      GH_REPO: command.repository,
                      GH_HOST: "github.com",
                      GH_PROMPT_DISABLED: "1",
                      GH_NO_UPDATE_NOTIFIER: "1",
                    }
                  : {}),
              }
            : { NOTION_API_TOKEN: credential.value, NOTION_KEYRING: "0" };
      const result = await env.exec(
        command.argv,
        {
          cwd: "cwd" in command ? (command.cwd ?? env.cwd) : home.value,
          inheritEnv: false,
          timeout: 60,
          env: {
            PATH: "/usr/local/bin:/usr/bin:/bin",
            HOME: home.value,
            ...variables,
          },
          onOutput: (chunk, _ctx, info) => {
            if (streams) streams[info.stream].push(chunk);
            else notion.push(chunk);
          },
        },
        context,
      );
      audit(result.ok && result.value.exitCode === 0 ? "succeeded" : "failed");
      if (!result.ok && kind !== "notion" && result.error.code === "timeout")
        return err(
          `The ${service} command timed out. A write may have reached ${service}. Check the remote state before retrying.`,
        );
      if (!result.ok)
        return err(
          "The integration client could not run. Check it is installed in your machine.",
        );
      const { exitCode } = result.value;
      if (streams)
        return ok({
          exitCode,
          stdout: streams.stdout.finish(),
          stderr: streams.stderr.finish(),
        });
      const visibleOutput = notion.finish();
      return exitCode === 0
        ? ok(visibleOutput)
        : err(
            `Client exited with status ${String(exitCode)}.\n${visibleOutput}`,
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
