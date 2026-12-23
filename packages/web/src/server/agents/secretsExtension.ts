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

import type { GrantRecipient } from "@/definitions/grant.defn";
import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
} from "@/definitions/secret.defn";
import type { Cradle } from "@/server/cradle";
import type { AgentRow, AgentService } from "@/server/services/AgentService";
import { MachineDoc } from "@/server/services/AgentSessionService";
import { administers } from "@/server/services/scopeAuthority";
import type { ScopeService } from "@/server/services/ScopeService";
import type {
  SecretError,
  SecretResolveError,
  SecretService,
  UsableSecret,
} from "@/server/services/SecretService";

import { actorText, agentTokens } from "./agentIdentity";
import { describeAllConnections } from "./connectionsExtension";
import { sessionAgent } from "./sessionAgent";
import { failure, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "integrations" | "secrets" | "scopes">;

type SecretsExtensions = {
  secrets: Extension;
  secretsAdminister: Extension;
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

  const actorOf = (agent: AgentRow) => ({
    kind: "agent" as const,
    id: agent.id,
    name: agent.name,
    address: agent.address,
  });

  const listOwn = defineTool({
    name: "list_secrets",
    description:
      "List the secrets you can use: key, description, whether the user has entered a value, and whether the grant names you or your scope. Never returns values.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agentId = await owner(api, context);
      if (agentId === undefined) return notDesk;
      const granted = await secrets().usable({ kind: "agent", id: agentId });
      return text(
        granted.length === 0
          ? "No secrets are granted to you or your scope."
          : granted.map((secret) => describeUsable(secret)).join("\n\n"),
      );
    },
  });

  const listAll = defineTool({
    name: "list_all_grants",
    description:
      "List every integration connection and secret with its grants: each scope or agent it is granted to, the connection level, by whom and when. Never returns secret values or credentials.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const [all, tokens] = await Promise.all([
        secrets().list(),
        agentTokens(deps),
      ]);
      return text(
        [
          "Connections:",
          await describeAllConnections(deps),
          "Secrets:",
          all.length === 0
            ? "No secrets exist yet."
            : all.map((secret) => describe(secret, tokens)).join("\n\n"),
        ].join("\n\n"),
      );
    },
  });

  const administrator = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | ToolExecutionResult> => {
    const agent = await caller(read, context);
    if (agent === undefined) return notDesk;
    if (!administers(agent))
      return failure(
        "Only administrators and people grant secrets. Ask the user to grant it in Settings > Secrets.",
      );
    return agent;
  };

  const recipient = async (args: {
    agent?: string | undefined;
    scope?: string | undefined;
  }): Promise<GrantRecipient | ToolExecutionResult> => {
    if ((args.agent === undefined) === (args.scope === undefined))
      return failure("Give exactly one of agent or scope.");
    if (args.agent !== undefined) {
      const agent = await agents().resolve(args.agent);
      return agent.isOk()
        ? { kind: "agent", id: agent.value.id }
        : failure(
            `No agent has the address ${args.agent}. Use list_agents to find the agent.`,
          );
    }
    const scope = await scopes().getBySlug(args.scope ?? "");
    return scope.isOk()
      ? { kind: "scope", id: scope.value.id }
      : failure(
          `No scope has the slug ${args.scope}. Use list_scopes to see the slugs.`,
        );
  };

  const declare = defineTool({
    name: "declare_secret",
    description:
      "Declare a new secret, or change the description of one you declared. It is granted to you only; the user enters the value in Settings > Secrets, or you set it with set_secret_value. Never returns values.",
    parameters: Type.Object({
      key: keyParameter,
      description: Type.Optional(
        Type.String({
          maxLength: SECRET_DESCRIPTION_MAX_LENGTH,
          description:
            "What the secret is for, shown to the user in Settings, such as GitHub token for the web repositories. Omit to keep the current description.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await caller(api, context);
      if (agent === undefined) return notDesk;
      const declared = await secrets().declare({
        agent: actorOf(agent),
        key: args.key,
        description: args.description?.trim(),
      });
      if (declared.isErr()) return secretFailure(declared.error);
      const secret = declared.value;
      return text(
        `${secret.valueSetAt === null ? `Declared ${secret.key}. Ask the user to enter its value in Settings > Secrets, or set it with set_secret_value.` : `Updated ${secret.key}.`}\n\n${describe(secret, await agentTokens(deps))}`,
      );
    },
  });

  const changeGrant = (name: "grant_secret" | "revoke_secret") =>
    defineTool({
      name,
      description:
        name === "grant_secret"
          ? "Grant a secret to an agent or a whole scope, so their commands can use it. A scope grant covers agents that join later. Grant only on a person's request."
          : "Revoke a secret from an agent or a scope. Their next command can no longer use it; it cannot recall copies.",
      parameters: Type.Object({
        key: keyParameter,
        agent: Type.Optional(
          Type.String({
            description: "The agent's address, for example #9a058e.",
          }),
        ),
        scope: Type.Optional(
          Type.String({
            description: "The scope's slug, for example web-app.",
          }),
        ),
      }),
      replay: "safe",
      execute: async (args, api, context) => {
        const agent = await administrator(api, context);
        if (!("administrator" in agent)) return agent;
        const target = await recipient(args);
        if (!isRecipient(target)) return target;
        const secret = await secrets().find(args.key);
        if (secret.isErr()) return secretFailure(secret.error);
        const changed =
          name === "grant_secret"
            ? await secrets().grant(secret.value.id, [target], actorOf(agent))
            : await secrets().revoke(secret.value.id, target, actorOf(agent));
        return changed.isOk()
          ? text(describe(changed.value, await agentTokens(deps)))
          : secretFailure(changed.error);
      },
    });

  const usage = section("secrets", () =>
    [
      "Secrets are values that the user enters in Settings > Secrets. The secret tools do not reveal their values.",
      'To give a bash command secrets, map environment variable names to secret keys in its secrets parameter, for example {"REGISTRY_TOKEN": "registry-publish"}. Only that command gets the values.',
      "Use list_secrets to see the secrets you can use: those granted to you or to your scope. Connection credentials are separate: use native integration tools or the authorized command tool for that connection.",
      "A person or an administrator grants secrets. A secret you declare with declare_secret is granted to you only.",
      "Never print, echo or write values to files that you later read. Output that contains a value shows [secret KEY] instead.",
      "When a secret has no value, ask the user to enter it in Settings > Secrets and to tell you when it is done. Never ask for a value in chat.",
      "When a service gives you a token or signing secret, store it with set_secret_value instead of keeping it in the conversation.",
    ].join("\n"),
  );

  const manageUsage = section(
    "secrets-administer",
    () =>
      "As an administrator, you can see every connection and secret and its grants with list_all_grants, and grant or revoke them for agents or whole scopes with grant_secret and revoke_secret. Grant only when a person asks, and only to the agents or scopes that need the secret.",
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
      "Set the value of a secret you declared, and declare it, granted to you only, if no secret has that key. Use it to store a token or signing secret that a service gave you. The value is never shown again.",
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
      const set = await secrets().setDeclaredValue({
        agent: actorOf(agent),
        key: args.key,
        value: args.value,
        description: args.description?.trim(),
      });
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
      "list_all_grants",
      "list_connections",
      "grant_connection",
      "revoke_connection",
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
      tools: [listOwn, declare, setValue],
      wraps: [
        wrapTool({ name: "bash" } as ToolRegistration, bashWrap),
        ...names.map((name) =>
          wrapTool({ name } as ToolRegistration, (tool) => redact(tool)),
        ),
      ],
    }),
    secretsAdminister: defineExtension({
      name: "secrets-administer",
      sections: [manageUsage],
      tools: [
        listAll,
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

function isRecipient(
  value: GrantRecipient | ToolExecutionResult,
): value is GrantRecipient {
  return "kind" in value && (value.kind === "agent" || value.kind === "scope");
}

function recipientText(
  grant: SecretDto["grants"][number],
  tokens: ReadonlyMap<string, string>,
): string {
  return `${grant.recipient.kind} ${actorText(grant.recipient, tokens)}`;
}

function describe(
  secret: SecretDto,
  tokens: ReadonlyMap<string, string>,
): string {
  return [
    `Key: ${secret.key}`,
    ...(secret.description === ""
      ? []
      : [`Description: ${secret.description}`]),
    `Value: ${secret.valueSetAt === null ? "not entered yet" : "entered"}`,
    ...(secret.declaredBy === null
      ? []
      : [`Declared by: ${actorText(secret.declaredBy, tokens)}`]),
    secret.grants.length === 0
      ? "Granted to: nobody"
      : `Granted to:\n${secret.grants
          .map(
            (grant) =>
              `- ${recipientText(grant, tokens)}, by ${actorText(grant.grantedBy, tokens)} on ${grant.grantedAt.toISOString()}`,
          )
          .join("\n")}`,
  ].join("\n");
}

function describeUsable(secret: UsableSecret): string {
  return [
    `Key: ${secret.key}`,
    ...(secret.description === ""
      ? []
      : [`Description: ${secret.description}`]),
    `Value: ${secret.valueSetAt === null ? "not entered yet" : "entered"}`,
    `Granted to: ${secret.via.map((via) => (via === "agent" ? "you" : "your scope")).join(" and ")}`,
  ].join("\n");
}

function resolveText(error: SecretResolveError): string {
  switch (error.type) {
    case "INVALID_ENV_NAME":
      return `${error.data.name} is not a valid environment variable name.`;
    case "SECRET_NOT_FOUND":
      return `No secret has the key ${error.data.key}. Use list_secrets to see your secrets.`;
    case "NOT_GRANTED":
      return `The secret ${error.data.key} is not granted to you or your scope. Ask the user to grant it.`;
    case "NO_VALUE":
      return `The secret ${error.data.key} has no value yet. Ask the user to enter it in Settings > Secrets and to tell you when it is done.`;
  }
}

function secretFailure(error: SecretError): ToolExecutionResult {
  switch (error.type) {
    case "GRANT_FORBIDDEN":
      return failure("Only administrators and people grant or revoke secrets.");
    case "SECRET_NOT_FOUND":
      return failure("No secret has that key. Use list_secrets to see yours.");
    case "GRANT_NOT_FOUND":
      return failure("The secret is not granted to that agent or scope.");
    case "KEY_TAKEN":
    case "NOT_DECLARER":
      return failure(
        "Another secret already has that key, and you did not declare it. Choose another key, or ask the user to set the value.",
      );
    case "RECIPIENT_NOT_FOUND":
      return failure("No agent or scope matches.");
    case "INVALID_VALUE":
      return failure("The value is not valid.");
    case "SECRET_NAME_CONFLICT":
      return failure(
        `The trigger ${error.data.trigger} already has a private secret named ${error.data.key}.`,
      );
    case "SIGNING_KEY_AS_SECRET":
      return failure(
        `${error.data.key} is the signing key of the webhook ${error.data.trigger}, so its handler cannot have it as a secret too.`,
      );
    case "TOO_MANY_SECRETS":
      return failure(
        `The trigger ${error.data.trigger} already has the most secrets it can hold.`,
      );
  }
}
