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
import { mintGithubCommandToken } from "@/server/integrations/githubApp";
import { MachineWaitError } from "@/server/machines/MachineCapacity";
import type { PlaceholderGrant } from "@/server/machines/placeholders";
import type { IntegrationRow } from "@/server/services/IntegrationService";
import { callTool } from "@/server/triggers/handlerSandbox";
import { publicFetch } from "@/server/triggers/hosts";

import { chooseConnection, DISCOVERY_NOTE } from "./connectionChoice";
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
  | "integrationClis"
  | "runner"
  | "agents"
  | "secretCipher"
  | "secrets"
  | "logger"
>;
const NTN_API_VERSION = "2025-09-03";

function cliName(executable: string | undefined): string | undefined {
  if (executable === undefined) return undefined;
  return posix.dirname(executable) === INTEGRATIONS_BIN_PATH
    ? posix.basename(executable)
    : undefined;
}

const GITHUB_HOSTS = ["api.github.com", "uploads.github.com", "github.com"];

function placeholderTarget(
  command: Extract<
    NonNullable<ReturnType<typeof commandInvocation>>,
    { argv: string[] }
  >,
  gitlabHost: string,
): Pick<PlaceholderGrant, "hosts" | "headers" | "repositoryPath"> {
  if ("repository" in command)
    return {
      hosts: GITHUB_HOSTS,
      headers: ["authorization"],
      repositoryPath: command.repository,
    };
  if ("project" in command)
    return {
      hosts: [gitlabHost],
      headers: ["authorization", "private-token"],
    };
  return { hosts: ["api.notion.com"], headers: ["authorization"] };
}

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
  async function current(chosen?: string) {
    if (!agentId) return;
    const agent = await deps.agents.get(agentId);
    if (agent.isErr() || agent.value.archivedAt !== null) return;
    scopeId = agent.value.scopeId;
    const native = await deps.integrations.eligibleConnections(
      agent.value,
      kind,
      "native",
    );
    const granted = await deps.integrations.eligibleConnections(
      agent.value,
      kind,
      "command",
    );
    const choice =
      chosen === undefined
        ? chooseConnection(granted, input.connection, service, native)
        : ok(granted.find((row) => row.id === chosen));
    if (choice.isOk()) connectionId = choice.value?.id;
    return { native, granted, choice, scopeId, agentId: agent.value.id };
  }
  try {
    const command = commandInvocation(client, input);
    operation =
      command?.operation ??
      (Object.keys(input).length === 0 ? "inspect" : "unsupported");
    const access = await current();
    if (!access) return denied("No active desk connection is available.");
    if (Object.keys(input).length === 0) {
      audit("inspected");
      const granted = new Set(access.granted.map((row) => row.id));
      if (access.native.length === 0)
        return ok(
          "No connection of this service is granted to you or your scope. Use list_connections to see the connections you can use, and ask the user to grant one.",
        );
      return ok(
        `${JSON.stringify(
          access.native.map((row) => ({
            connection: row.name,
            id: row.id,
            ...(kind === "gitlab"
              ? { host: deps.integrations.allowedHosts(row).join(", ") }
              : {}),
            commandAccess: granted.has(row.id),
          })),
        )}\n${DISCOVERY_NOTE}`,
      );
    }
    if (access.choice.isErr()) return denied(access.choice.error);
    const connection = access.choice.value;
    if (connection === undefined)
      return denied("Command access changed. Request access again.");
    if (!command || (!env && command.operation !== "request"))
      return denied("Unsupported command or unavailable machine.");
    if (!connection.credentialCiphertext)
      return denied("The connection has no credential.");
    const [gitlabHost = ""] =
      kind === "gitlab" ? deps.integrations.allowedHosts(connection) : [];
    if (kind === "gitlab" && gitlabHost === "")
      return denied("The connection has no valid GitLab instance URL.");
    if (command.operation === "request")
      return await runRequest(deps, command, connection, {
        unchanged: async () => {
          const now = await current(connection.id);
          const row = now?.choice.isOk() ? now.choice.value : undefined;
          return (
            now?.scopeId === access.scopeId &&
            row?.credentialCiphertext === connection.credentialCiphertext
          );
        },
        audit,
        denied,
      });
    if (!env) return denied("Unsupported command or unavailable machine.");
    const cli = cliName(command.argv[0]);
    if (cli !== undefined) {
      const ready = await deps.integrationClis.ready(cli);
      if (ready.isErr()) {
        audit("failed");
        return err(ready.error);
      }
    }
    const home = await env.createTempDir("connection-", context);
    if (!home.ok)
      return denied(
        home.error.cause instanceof MachineWaitError
          ? home.error.message
          : "Could not isolate client configuration.",
      );
    try {
      const unchanged = async () => {
        const now = await current(connection.id);
        const row = now?.choice.isOk() ? now.choice.value : undefined;
        return (
          now?.scopeId === access.scopeId &&
          row?.authMode === connection.authMode &&
          row.credentialCiphertext === connection.credentialCiphertext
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
      const issued = deps.runner.placeholders.issue(env.id, {
        agentId: access.agentId,
        connectionId: connection.id,
        token: credential.value,
        ...placeholderTarget(command, gitlabHost),
        allowed: unchanged,
      });
      try {
        audit("allowed");
        const placeholder = issued.value;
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
              ? glabEnvironment(
                  placeholder,
                  gitlabHost,
                  home.value,
                  command.project,
                )
              : gitlabGitEnvironment(placeholder, gitlabHost)
            : "repository" in command
              ? {
                  ...githubGitEnvironment(placeholder, command.repository),
                  ...(command.operation === "gh"
                    ? {
                        GH_TOKEN: placeholder,
                        GH_REPO: command.repository,
                        GH_HOST: "github.com",
                        GH_PROMPT_DISABLED: "1",
                        GH_NO_UPDATE_NOTIFIER: "1",
                        GH_NO_EXTENSION_UPDATE_NOTIFIER: "1",
                        GH_TELEMETRY: "false",
                      }
                    : {}),
                }
              : {
                  NOTION_API_TOKEN: placeholder,
                  NOTION_KEYRING: "0",
                  NOTION_API_VERSION: NTN_API_VERSION,
                };
        const result = await env.exec(
          command.argv,
          {
            cwd: "cwd" in command ? (command.cwd ?? env.cwd) : home.value,
            inheritEnv: false,
            timeout: 60,
            env: {
              PATH: COMMAND_PATH,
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
        audit(
          result.ok && result.value.exitCode === 0 ? "succeeded" : "failed",
        );
        if (!result.ok && result.error.cause instanceof MachineWaitError)
          return err(result.error.message);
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
        issued.release();
      }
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
