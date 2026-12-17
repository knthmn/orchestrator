import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  defineTool,
  type Extension,
  section,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolRegistration,
  wrapTool,
} from "@earendil-works/pi-durable";
import type { ExecutionEnv } from "@earendil-works/pi-durable/env";
import { Type } from "typebox";

import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
} from "@/definitions/secret.defn";
import { scopeSlugs } from "@/lib/scopeTree";
import type { Cradle } from "@/server/cradle";
import type { AgentRow, AgentService } from "@/server/services/AgentService";
import { MachineDoc } from "@/server/services/AgentSessionService";
import { managesLocal } from "@/server/services/scopeAuthority";
import type { ScopeService } from "@/server/services/ScopeService";
import type {
  SecretError,
  SecretResolveError,
  SecretService,
  SecretWithAgents,
} from "@/server/services/SecretService";

import { sessionAgent } from "./sessionAgent";
import { failure, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "secrets" | "scopes">;

type SecretsExtensions = {
  secrets: Extension;
  secretsManage: Extension;
};

const BINDINGS_MAX = 20;

const keyParameter = Type.String({
  pattern: SECRET_KEY_PATTERN.source,
  description:
    "The secret's key, such as github or notion. Letters, digits, dots, dashes and underscores.",
});

export function createSecretsExtensions(
  deps: Deps,
  wrappedToolNames: readonly string[],
): SecretsExtensions {
  const secrets = (): SecretService => deps.secrets;
  const agents = (): AgentService => deps.agents;
  const scopes = (): ScopeService => deps.scopes;

  const owner = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<string | undefined> => {
    const machine = await read.snapshot(MachineDoc, context);
    return machine === undefined || machine.owner === ""
      ? undefined
      : machine.owner;
  };

  const caller = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | undefined> => sessionAgent(agents(), read, context);

  const notDesk = failure("This session is not an agent's desk.");

  const listOwn = defineTool({
    name: "list_secrets",
    description:
      "List the secrets granted to you: key, description and whether the user has entered a value. Never returns values.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agentId = await owner(api, context);
      if (agentId === undefined) return notDesk;
      const [granted, all] = await Promise.all([
        secrets().listForAgent(agentId),
        scopes().list(),
      ]);
      const slugs = scopeSlugs(all);
      return text(
        granted.length === 0
          ? "No secrets are granted to you."
          : granted.map((secret) => describe(secret, slugs)).join("\n\n"),
      );
    },
  });

  const listAll = defineTool({
    name: "list_all_secrets",
    description:
      "List the secrets of your scope: key, description, whether the user has entered a value, and the agents they are granted to. Never returns values.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agent = await caller(api, context);
      if (agent === undefined) return notDesk;
      const [all, scopeRows] = await Promise.all([
        secrets().list(),
        scopes().list(),
      ]);
      const slugs = scopeSlugs(scopeRows);
      const shown = all.filter((secret) => secret.scopeId === agent.scopeId);
      return text(
        shown.length === 0
          ? "No secrets are declared in your scope."
          : shown
              .map((secret) => describe(secret, slugs, { withAgents: true }))
              .join("\n\n"),
      );
    },
  });

  const manager = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | ToolExecutionResult> => {
    const agent = await caller(read, context);
    if (agent === undefined) return notDesk;
    if (!managesLocal(agent, agent.scopeId))
      return failure(
        "You do not manage your scope, so you cannot declare, grant or revoke secrets.",
      );
    return agent;
  };

  const agentIds = async (
    caller: AgentRow,
    refs: readonly string[],
  ): Promise<string[] | ToolExecutionResult> => {
    const ids: string[] = [];
    for (const ref of refs) {
      const agent = await agents().resolve(ref);
      if (agent.isErr()) {
        return failure(
          `No agent has the address ${ref}. Use list_agents to find the agent.`,
        );
      }
      if (agent.value.scopeId !== caller.scopeId) {
        return failure(
          `The agent ${ref} is not in your scope. Grant secrets only to agents of your scope.`,
        );
      }
      ids.push(agent.value.id);
    }
    return ids;
  };

  const declare = defineTool({
    name: "declare_secret",
    description:
      "Declare a secret in your scope, or change the description of an existing one, and grant it to agents of your scope. The user enters the value in Settings > Raw secrets. Never returns values.",
    parameters: Type.Object({
      key: keyParameter,
      description: Type.Optional(
        Type.String({
          maxLength: SECRET_DESCRIPTION_MAX_LENGTH,
          description:
            "What the secret is for, shown to the user in Settings, such as GitHub token for the web repositories. Omit to keep the current description.",
        }),
      ),
      agents: Type.Optional(
        Type.Array(Type.String(), {
          maxItems: 50,
          description:
            "Addresses of the agents to grant the secret to, in addition to its current grants. Default: you.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await manager(api, context);
      if (!("managesScope" in agent)) return agent;
      const ids = await agentIds(agent, args.agents ?? [agent.id]);
      if (!Array.isArray(ids)) return ids;
      const declared = await secrets().declare({
        scopeId: agent.scopeId,
        key: args.key,
        description: args.description?.trim(),
        agentIds: ids,
        granter: { agentId: agent.id },
      });
      if (declared.isErr()) return secretFailure(declared.error);
      const secret = declared.value;
      return text(
        `${secret.valueSetAt === null ? `Declared ${secret.key}. Ask the user to enter its value in Settings > Raw secrets.` : `Updated ${secret.key}.`}\n\n${describe(secret, scopeSlugs(await scopes().list()), { withAgents: true })}`,
      );
    },
  });

  const changeGrant = (name: "grant_secret" | "revoke_secret") =>
    defineTool({
      name,
      description:
        name === "grant_secret"
          ? "Grant a secret of your scope to an agent of your scope, so its commands can use it."
          : "Revoke a secret of your scope from an agent, including grants made by others. Its next command can no longer use it.",
      parameters: Type.Object({
        key: keyParameter,
        agent: Type.String({
          description: "The agent's address, for example #9a058e",
        }),
      }),
      replay: "safe",
      execute: async (args, api, context) => {
        const agent = await manager(api, context);
        if (!("managesScope" in agent)) return agent;
        const target = await agents().resolve(args.agent);
        if (target.isErr()) {
          return failure(
            `No agent has the address ${args.agent}. Use list_agents to find the agent.`,
          );
        }
        if (target.value.scopeId !== agent.scopeId) {
          return failure(
            `The agent ${args.agent} is not in your scope. Grant secrets only to agents of your scope.`,
          );
        }
        const secret = await secrets().find(agent.scopeId, args.key);
        if (secret.isErr()) return secretFailure(secret.error);
        const changed =
          name === "grant_secret"
            ? await secrets().grant(secret.value.id, target.value.id, {
                agentId: agent.id,
              })
            : await secrets().revoke(secret.value.id, target.value.id, {
                agentId: agent.id,
              });
        return changed.isOk()
          ? text(
              describe(changed.value, scopeSlugs(await scopes().list()), {
                withAgents: true,
              }),
            )
          : secretFailure(changed.error);
      },
    });

  const usage = section("secrets", () =>
    [
      "Raw secrets are values that the user enters in Settings > Raw secrets. The secret tools do not reveal their values.",
      'To give a bash command secrets, map environment variable names to secret keys in its secrets parameter, for example {"REGISTRY_TOKEN": "registry-publish"}. Only that command gets the values.',
      "Use list_secrets to see the raw secrets granted to you. Connection credentials are separate: use native integration tools or the authorized command tool for that connection.",
      "Your commands use the secret with the requested key of your own scope, once it is granted to you.",
      "Never print, echo or write values to files that you later read. Output that contains a value shows [secret KEY] instead.",
      "When a secret has no value, ask the user to enter it in Settings > Raw secrets and to tell you when it is done. Never ask for a value in chat.",
      "When a service gives you a token or signing secret, store it with set_secret_value instead of keeping it in the conversation.",
    ].join("\n"),
  );

  const manageUsage = section(
    "secrets-manage",
    () =>
      "As an agent that manages your scope, you manage its secrets: list them with list_all_secrets, declare them with declare_secret, and grant or revoke them for agents of your scope with grant_secret and revoke_secret. Grant a secret only to the agents that need it.",
  );

  const bashWrap = (tool: ToolRegistration): ToolRegistration => {
    const schema = tool.parameters as unknown as {
      properties: Record<string, unknown>;
    };
    return {
      ...tool,
      description: `${tool.description} To give the command secrets, map environment variable names to secret keys in secrets.`,
      parameters: {
        ...schema,
        properties: {
          ...schema.properties,
          secrets: Type.Record(Type.String(), Type.String(), {
            maxProperties: BINDINGS_MAX,
            description:
              'Environment variables from secret keys, such as {"REGISTRY_TOKEN": "registry-publish"}.',
          }),
        },
      },
      execute: async (args, api, context) => {
        const { secrets: bindings, ...rest } = args as {
          secrets?: Record<string, string>;
        } & Record<string, unknown>;
        if (bindings === undefined || Object.keys(bindings).length === 0) {
          return tool.execute(rest, api, context);
        }
        const agentId = await owner(api, context);
        if (agentId === undefined) {
          return failure(
            "This session is not an agent's desk, so it has no secrets. The command did not run.",
          );
        }
        const resolved = await secrets().resolve(agentId, bindings);
        if (resolved.isErr()) {
          return failure(
            `${resolveText(resolved.error)} The command did not run.`,
          );
        }
        const env = api.env;
        if (env === undefined) return tool.execute(rest, api, context);
        return tool.execute(
          rest,
          { ...api, env: withEnv(env, resolved.value) },
          context,
        );
      },
    };
  };

  const setValue = defineTool({
    name: "set_secret_value",
    description:
      "Set the value of a secret of your scope, and create the secret in your scope if it does not exist there. Use it to store a token or signing secret that a service gave you. The value is never shown again.",
    parameters: Type.Object({
      key: keyParameter,
      value: Type.String({
        minLength: SECRET_VALUE_MIN_LENGTH,
        maxLength: SECRET_VALUE_MAX_LENGTH,
      }),
      description: Type.Optional(
        Type.String({ maxLength: SECRET_DESCRIPTION_MAX_LENGTH }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await caller(api, context);
      if (agent === undefined) return notDesk;
      const declared = await secrets().declare({
        scopeId: agent.scopeId,
        key: args.key,
        description: args.description?.trim(),
        agentIds: [],
      });
      if (declared.isErr()) return secretFailure(declared.error);
      const set = await secrets().setValue(declared.value.id, args.value);
      return set.isOk()
        ? text(`Set the value of ${args.key}.`)
        : secretFailure(set.error);
    },
  });

  const redact = (tool: ToolRegistration): ToolRegistration =>
    secrets().redactor.tool(tool, () => secrets().loadRedactions());

  const names = [
    ...new Set([
      ...wrappedToolNames,
      "list_secrets",
      "list_all_secrets",
      "declare_secret",
      "grant_secret",
      "revoke_secret",
      "set_secret_value",
    ]),
  ];

  return {
    secrets: defineExtension({
      name: "secrets",
      sections: [usage],
      tools: [listOwn, setValue],
      wraps: [
        wrapTool({ name: "bash" } as ToolRegistration, bashWrap),
        ...names.map((name) =>
          wrapTool({ name } as ToolRegistration, (tool) => redact(tool)),
        ),
      ],
    }),
    secretsManage: defineExtension({
      name: "secrets-manage",
      sections: [manageUsage],
      tools: [
        listAll,
        declare,
        changeGrant("grant_secret"),
        changeGrant("revoke_secret"),
      ],
    }),
  };
}

function withEnv(
  env: ExecutionEnv,
  vars: Record<string, string>,
): ExecutionEnv {
  return new Proxy(env, {
    get(target, property) {
      if (property === "exec") {
        const exec: ExecutionEnv["exec"] = (command, options, context) =>
          target.exec(
            command,
            { ...options, env: { ...options?.env, ...vars } },
            context,
          );
        return exec;
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

function describe(
  secret: SecretWithAgents,
  slugs: Map<string, string>,
  options: { withAgents?: boolean; note?: string | undefined } = {},
): string {
  return [
    `Key: ${secret.key}`,
    `Scope: ${slugs.get(secret.scopeId) ?? "unknown"}`,
    ...(secret.description === ""
      ? []
      : [`Description: ${secret.description}`]),
    `Value: ${secret.valueSetAt === null ? "not entered yet" : "entered"}`,
    ...(options.withAgents === true
      ? [
          `Granted to: ${secret.agentAddresses.length === 0 ? "no agent" : secret.agentAddresses.map((address) => `#${address}`).join(", ")}`,
        ]
      : []),
    ...secret.grants.map(
      (grant) =>
        `Grant to ${secret.agentAddresses[secret.agentIds.indexOf(grant.agentId)] ?? grant.agentId}: ${grant.grantedByName === null ? "made before grants were recorded" : `by ${grant.grantedByName}${grant.grantedByAgentId === null ? " (person)" : " (agent)"}`}${grant.grantedAt === null ? "" : ` on ${grant.grantedAt.toISOString()}`}`,
    ),
    ...(options.note === undefined ? [] : [options.note]),
  ].join("\n");
}

function resolveText(error: SecretResolveError): string {
  switch (error.type) {
    case "INVALID_ENV_NAME":
      return `${error.data.name} is not a valid environment variable name.`;
    case "SECRET_NOT_FOUND":
      return `No secret with the key ${error.data.key} belongs to your scope. Use list_secrets to see your secrets.`;
    case "NOT_GRANTED":
      return `The secret ${error.data.key} is not granted to you. Ask an agent that manages your scope, or the user, to grant it.`;
    case "NO_VALUE":
      return `The secret ${error.data.key} has no value yet. Ask the user to enter it in Settings > Raw secrets and to tell you when it is done.`;
  }
}

function secretFailure(error: SecretError): ToolExecutionResult {
  switch (error.type) {
    case "GRANT_FORBIDDEN":
      return failure(
        "You may grant or revoke only the secrets of the scope you manage.",
      );
    case "SECRET_NOT_FOUND":
      return failure(
        "No secret has that key in that scope. Use list_all_secrets to see the keys.",
      );
    case "KEY_TAKEN":
      return failure("Another secret of the scope already has that key.");
    case "AGENT_NOT_FOUND":
      return failure(
        "No agent has that address. Use list_agents to find the agent.",
      );
    case "AGENT_OUTSIDE_SCOPE":
      return failure("A secret can be granted only to agents of its scope.");
    case "SCOPE_NOT_FOUND":
      return failure(
        "No scope has that slug. Use list_scopes to see the slugs.",
      );
    case "INVALID_VALUE":
      return failure("The value is not valid.");
  }
}
