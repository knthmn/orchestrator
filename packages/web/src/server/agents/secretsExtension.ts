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
import { ancestorIds, isWithin, scopeSlugs } from "@/lib/scopeTree";
import type { Cradle } from "@/server/cradle";
import type { AgentRow, AgentService } from "@/server/services/AgentService";
import { MachineDoc } from "@/server/services/AgentSessionService";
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

  const shadowed = async (scopeId: string, key: string) => {
    const inherited = await secrets().wouldShadow(scopeId, key);
    if (inherited === undefined) return undefined;
    const slugs = scopeSlugs(await scopes().list());
    return {
      above: slugs.get(inherited.scopeId) ?? inherited.scopeId,
      own: slugs.get(scopeId) ?? scopeId,
    };
  };

  const shadowRefusal = async (scopeId: string, key: string) => {
    const found = await shadowed(scopeId, key);
    return found === undefined
      ? undefined
      : `The key ${key} belongs to the secret of the scope @${found.above} above yours. Only an agent that manages your scope can create a secret with the same key in it. Use another key.`;
  };

  const shadowNote = async (scopeId: string, key: string) => {
    const found = await shadowed(scopeId, key);
    return found === undefined
      ? ""
      : ` It shadows the secret ${key} of the scope @${found.above} for the agents of @${found.own} and the scopes below it.`;
  };

  const outsideScope = failure(
    "That secret belongs to a scope outside yours. You manage only the secrets of your scope and the scopes below it. Use list_all_secrets to see them.",
  );

  const scopeIdOf = async (
    agent: AgentRow,
    slug: string | undefined,
  ): Promise<string | ToolExecutionResult> => {
    if (slug === undefined) return agent.scopeId;
    const scope = await scopes().getBySlug(slug);
    if (scope.isErr()) {
      return failure(
        "No scope has that slug. Use list_scopes to see the slugs.",
      );
    }
    const all = await scopes().list();
    return isWithin(all, scope.value.id, agent.scopeId)
      ? scope.value.id
      : outsideScope;
  };

  const scopeParameter = Type.Optional(
    Type.String({
      description:
        "The slug of the scope that owns the secret: your scope or one below it.",
    }),
  );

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
      const agent = await caller(api, context);
      return text(
        granted.length === 0
          ? "No secrets are granted to you."
          : granted
              .map((secret) =>
                describe(secret, slugs, {
                  note: secret.shadowed
                    ? "Shadowed: a secret with the same key in a nearer scope is used instead."
                    : agent?.managesScope === true &&
                        secret.scopeId !== agent.scopeId &&
                        isWithin(all, agent.scopeId, secret.scopeId)
                      ? "You can pass this secret on to agents in your managed tree."
                      : undefined,
                }),
              )
              .join("\n\n"),
      );
    },
  });

  const listAll = defineTool({
    name: "list_all_secrets",
    description:
      "List the secrets of your scope and the scopes below it: key, scope, description, whether the user has entered a value, and the agents they are granted to. Also lists the secrets of the scopes above yours, which you may pass on within your managed tree if granted to you, but cannot otherwise change. Never returns values.",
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
      const above = ancestorIds(scopeRows, agent.scopeId).filter(
        (id) => id !== agent.scopeId,
      );
      const shown = all.filter(
        (secret) =>
          (above.includes(secret.scopeId) && secret.includeChildScopes) ||
          isWithin(scopeRows, secret.scopeId, agent.scopeId),
      );
      return text(
        shown.length === 0
          ? "No secrets are declared."
          : shown
              .map((secret) => {
                const shadows = all.some(
                  (other) =>
                    other.key === secret.key &&
                    other.scopeId !== secret.scopeId &&
                    isWithin(scopeRows, secret.scopeId, other.scopeId),
                );
                return describe(secret, slugs, {
                  withAgents: true,
                  note: above.includes(secret.scopeId)
                    ? secret.agentIds.includes(agent.id)
                      ? "You can pass this secret on within your managed tree."
                      : "Read-only: not granted to you."
                    : shadows
                      ? "Shadows a secret with the same key in a scope above."
                      : undefined,
                });
              })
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
    if (!agent.managesScope)
      return failure(
        "You do not manage a scope, so you cannot declare, grant or revoke secrets.",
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
      if (!(await scopes().isWithin(agent.value.scopeId, caller.scopeId))) {
        return failure(
          `The agent ${ref} is outside the scopes you manage. Use list_scopes to see them.`,
        );
      }
      ids.push(agent.value.id);
    }
    return ids;
  };

  const declare = defineTool({
    name: "declare_secret",
    description:
      "Declare a secret in your scope or a scope below it, or change the description of an existing one, and grant it to agents in that scope or below. The user enters the value in Settings > Raw secrets. Never returns values.",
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
      scope: scopeParameter,
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await manager(api, context);
      if (!("managesScope" in agent)) return agent;
      const scopeId = await scopeIdOf(agent, args.scope);
      if (typeof scopeId !== "string") return scopeId;
      const ids = await agentIds(agent, args.agents ?? [agent.id]);
      if (!Array.isArray(ids)) return ids;
      const note = await shadowNote(scopeId, args.key);
      const declared = await secrets().declare({
        scopeId,
        key: args.key,
        description: args.description?.trim(),
        agentIds: ids,
        granter: { agentId: agent.id },
      });
      if (declared.isErr()) return secretFailure(declared.error);
      const secret = declared.value;
      return text(
        `${secret.valueSetAt === null ? `Declared ${secret.key}. Ask the user to enter its value in Settings > Raw secrets.` : `Updated ${secret.key}.`}${note}\n\n${describe(secret, scopeSlugs(await scopes().list()), { withAgents: true })}`,
      );
    },
  });

  const changeGrant = (name: "grant_secret" | "revoke_secret") =>
    defineTool({
      name,
      description:
        name === "grant_secret"
          ? "Grant a secret to an agent, so its commands can use it. The agent must be in your managed tree and in the secret's scope or below it. You may pass on a secret from a scope above yours only if it is granted to you."
          : "Revoke all grant sources of this secret for the named agent, including grants made by others. Its next command can no longer use it. Recursive cleanup removes unsupported passed-on grants, but preserves downstream agents supported by independent grants.",
      parameters: Type.Object({
        key: keyParameter,
        agent: Type.String({
          description: "The agent's address, for example #9a058e",
        }),
        scope: Type.Optional(
          Type.String({
            description:
              "The slug of the scope that owns the secret. Default: the nearest secret with this key above the agent, the one its commands use.",
          }),
        ),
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
        let secret;
        if (args.scope === undefined) {
          const owners = await secrets().visibleScopeIds(
            target.value.scopeId,
            args.key,
          );
          if (name === "grant_secret" && owners.length > 1) {
            const slugs = scopeSlugs(await scopes().list());
            const listed = owners
              .map((id) => `@${slugs.get(id) ?? id}`)
              .join(", ");
            return failure(
              `Secrets with the key ${args.key} belong to more than one scope the agent can see: ${listed}. Give scope to choose one.`,
            );
          }
          secret = await secrets().nearest(target.value.scopeId, args.key);
        } else {
          const scope = await scopes().getBySlug(args.scope);
          if (scope.isErr()) {
            return failure(
              "No scope has that slug. Use list_scopes to see the slugs.",
            );
          }
          secret = await secrets().find(scope.value.id, args.key);
        }
        if (secret.isErr()) return secretFailure(secret.error);
        const all = await scopes().list();
        const inherited =
          isWithin(all, agent.scopeId, secret.value.scopeId) &&
          secret.value.scopeId !== agent.scopeId;
        if (
          !isWithin(all, secret.value.scopeId, agent.scopeId) &&
          !(inherited && secret.value.agentIds.includes(agent.id))
        ) {
          return failure(
            "You may pass on a secret from a scope above yours only if that exact secret is granted to you.",
          );
        }
        if (!isWithin(all, target.value.scopeId, agent.scopeId)) {
          return failure(
            `The agent ${args.agent} is outside the scopes you manage. Use list_scopes to see them.`,
          );
        }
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
              `${describe(changed.value, scopeSlugs(all), { withAgents: true })}${name === "revoke_secret" ? `\nRemoved ${String(secret.value.grants.length - changed.value.grants.length)} grants, including passed-on grants.` : ""}`,
            )
          : secretFailure(changed.error);
      },
    });

  const usage = section("secrets", () =>
    [
      "Raw secrets are values that the user enters in Settings > Raw secrets. The secret tools do not reveal their values.",
      'To give a bash command secrets, map environment variable names to secret keys in its secrets parameter, for example {"REGISTRY_TOKEN": "registry-publish"}. Only that command gets the values.',
      "Use list_secrets to see the raw secrets granted to you. Connection credentials are separate: use native integration tools or the authorized command tool for that connection.",
      "You can use a granted secret in its own scope, or in a child scope if its owner allows child scopes. The nearest secret with the requested key wins; an unavailable secret does not expose a farther one.",
      "Never print, echo or write values to files that you later read. Output that contains a value shows [secret KEY] instead.",
      "When a secret has no value, ask the user to enter it in Settings > Raw secrets and to tell you when it is done. Never ask for a value in chat.",
      "When a service gives you a token or signing secret, store it with set_secret_value instead of keeping it in the conversation.",
    ].join("\n"),
  );

  const manageUsage = section(
    "secrets-manage",
    () =>
      "As an agent that manages a scope, you manage the secrets of your scope and the scopes below it: list them with list_all_secrets, declare them with declare_secret, and grant or revoke them for agents with grant_secret and revoke_secret. New secrets allow grants only in their own scope. A person can include child scopes in Settings > Raw secrets. You may also pass on a secret from a scope above yours if that exact secret is granted to you, only within your managed tree. Losing your grant removes unsupported grants passed on from it recursively. A direct revoke removes all sources for the named recipient, including grants made by others. Independent grants protect downstream recipients during recursive cleanup, not the directly revoked recipient. Grant a secret only to the agents that need it.",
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
        const resolved = await deps.scopes.access.use(() =>
          secrets().resolve(agentId, bindings),
        );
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
      let note = "";
      if (agent.managesScope) {
        note = await shadowNote(agent.scopeId, args.key);
      } else {
        const refusal = await shadowRefusal(agent.scopeId, args.key);
        if (refusal !== undefined) return failure(refusal);
      }
      const declared = await secrets().declare({
        scopeId: agent.scopeId,
        key: args.key,
        description: args.description?.trim(),
        agentIds: [],
      });
      if (declared.isErr()) return secretFailure(declared.error);
      const set = await secrets().setValue(declared.value.id, args.value);
      return set.isOk()
        ? text(`Set the value of ${args.key}.${note}`)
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
    `Grant eligibility: ${secret.includeChildScopes ? "scope and descendants" : "this scope only"}`,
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
      return `No secret with the key ${error.data.key} belongs to your scope or a scope above it. Use list_secrets to see your secrets.`;
    case "NOT_GRANTED":
      return `The secret ${error.data.key} is not granted to you. Ask an agent that manages your scope, or the user, to grant it.`;
    case "NO_VALUE":
      return `The secret ${error.data.key} has no value yet. Ask the user to enter it in Settings > Raw secrets and to tell you when it is done.`;
  }
}

function secretFailure(error: SecretError): ToolExecutionResult {
  switch (error.type) {
    case "STALE_PREVIEW":
      return failure("Secret access changed. Review it again before saving.");
    case "GRANT_FORBIDDEN":
      return failure(
        "You may grant or revoke secrets only within your managed tree. A secret from a scope above yours must be granted to you first.",
      );
    case "SECRET_NOT_FOUND":
      return failure(
        "No secret has that key in that scope. Use list_all_secrets to see the keys.",
      );
    case "KEY_TAKEN":
      return failure("Another secret already has that key.");
    case "AGENT_NOT_FOUND":
      return failure(
        "No agent has that address. Use list_agents to find the agent.",
      );
    case "AGENT_OUTSIDE_SCOPE":
      return failure(
        "A secret can be granted only to agents in its scope or a scope below it.",
      );
    case "SCOPE_NOT_FOUND":
      return failure(
        "No scope has that slug. Use list_scopes to see the slugs.",
      );
    case "INVALID_VALUE":
      return failure("The value is not valid.");
  }
}
