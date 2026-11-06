import type { Context } from "@earendil-works/chord";
import { Type } from "@earendil-works/pi-ai";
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

import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
} from "@/definitions/secret.defn";
import type { Cradle } from "@/server/cradle";
import type { AgentService } from "@/server/services/AgentService";
import { MachineDoc } from "@/server/services/AgentSessionService";
import type {
  SecretError,
  SecretResolveError,
  SecretService,
  SecretWithAgents,
} from "@/server/services/SecretService";

import { failure, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "secrets">;

type SecretsExtensions = {
  secrets: Extension;
  secretsLead: Extension;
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

  const owner = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<string | undefined> => {
    const machine = await read.snapshot(MachineDoc, context);
    return machine === undefined || machine.owner === ""
      ? undefined
      : machine.owner;
  };

  const listOwn = defineTool({
    name: "list_secrets",
    description:
      "List the secrets granted to you: key, description and whether the user has entered a value. Never returns values.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agentId = await owner(api, context);
      if (agentId === undefined) {
        return failure("This session is not an agent's desk.");
      }
      const granted = await secrets().listForAgent(agentId);
      return text(
        granted.length === 0
          ? "No secrets are granted to you."
          : granted.map((secret) => describe(secret, false)).join("\n\n"),
      );
    },
  });

  const listAll = defineTool({
    name: "list_all_secrets",
    description:
      "List all secrets: key, description, whether the user has entered a value, and the agents they are granted to. Never returns values.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async () => {
      const all = await secrets().list();
      return text(
        all.length === 0
          ? "No secrets are declared."
          : all.map((secret) => describe(secret, true)).join("\n\n"),
      );
    },
  });

  const agentIds = async (
    slugs: readonly string[],
  ): Promise<string[] | ToolExecutionResult> => {
    const ids: string[] = [];
    for (const slug of slugs) {
      const agent = await agents().getBySlug(slug);
      if (agent.isErr()) {
        return failure(
          `No agent has the slug ${slug}. Use list_agents to see the slugs.`,
        );
      }
      ids.push(agent.value.id);
    }
    return ids;
  };

  const declare = defineTool({
    name: "declare_secret",
    description:
      "Declare a secret, or change the description of an existing one, and grant it to agents. The user enters the value in Settings > Secrets. Never returns values.",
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
            "Slugs of the agents to grant the secret to, in addition to its current grants. Default: lead.",
        }),
      ),
    }),
    replay: "safe",
    execute: async (args) => {
      const ids = await agentIds(args.agents ?? ["lead"]);
      if (!Array.isArray(ids)) return ids;
      const declared = await secrets().declare({
        key: args.key,
        description: args.description?.trim(),
        agentIds: ids,
      });
      if (declared.isErr()) return secretFailure(declared.error);
      const secret = declared.value;
      return text(
        `${secret.valueSetAt === null ? `Declared ${secret.key}. Ask the user to enter its value in Settings > Secrets.` : `Updated ${secret.key}.`}\n\n${describe(secret, true)}`,
      );
    },
  });

  const changeGrant = (name: "grant_secret" | "revoke_secret") =>
    defineTool({
      name,
      description:
        name === "grant_secret"
          ? "Grant a secret to an agent, so its commands can use it."
          : "Revoke an agent's grant of a secret. Its next command can no longer use it.",
      parameters: Type.Object({
        key: keyParameter,
        agent: Type.String({ description: "The agent's slug" }),
      }),
      replay: "safe",
      execute: async (args) => {
        const secret = await secrets().getByKey(args.key);
        if (secret.isErr()) return secretFailure(secret.error);
        const ids = await agentIds([args.agent]);
        if (!Array.isArray(ids)) return ids;
        const [agentId] = ids;
        if (agentId === undefined) return failure("No agent was given.");
        const changed =
          name === "grant_secret"
            ? await secrets().grant(secret.value.id, agentId)
            : await secrets().revoke(secret.value.id, agentId);
        return changed.isOk()
          ? text(describe(changed.value, true))
          : secretFailure(changed.error);
      },
    });

  const usage = section("secrets", () =>
    [
      "Secrets are credentials, such as API tokens, that the user enters in Settings > Secrets. You never see their values.",
      'To give a bash command secrets, map environment variable names to secret keys in its secrets parameter, for example {"GH_TOKEN": "github"}. Only that command gets the values.',
      "Use list_secrets to see the secrets granted to you. Git and gh credentials are secrets too, for example GH_TOKEN for gh and git over HTTPS.",
      "Never print, echo or write values to files that you later read. Output that contains a value shows [secret KEY] instead.",
      "When a secret has no value, ask the user to enter it in Settings > Secrets and to tell you when it is done. Never ask for a value in chat.",
      "When a service gives you a token or signing secret, store it with set_secret_value instead of keeping it in the conversation.",
    ].join("\n"),
  );

  const leadUsage = section(
    "secrets-lead",
    () =>
      "As the lead, you list all secrets and their agents with list_all_secrets, declare secrets with declare_secret, and grant or revoke them for agents with grant_secret and revoke_secret. Grant a secret only to the agents that need it.",
  );

  const bashWrap = (tool: ToolRegistration): ToolRegistration => {
    const properties = (
      tool.parameters as unknown as { properties: Record<string, never> }
    ).properties;
    return {
      ...tool,
      description: `${tool.description} To give the command secrets, map environment variable names to secret keys in secrets.`,
      parameters: Type.Object({
        ...properties,
        secrets: Type.Optional(
          Type.Record(Type.String(), Type.String(), {
            maxProperties: BINDINGS_MAX,
            description:
              'Environment variables from secret keys, such as {"GH_TOKEN": "github"}.',
          }),
        ),
      }),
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
      "Set the value of a secret, and create the secret if it does not exist. Use it to store a token or signing secret that a service gave you. The value is never shown again.",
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
    execute: async (args) => {
      const declared = await secrets().declare({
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
    secretsLead: defineExtension({
      name: "secrets-lead",
      sections: [leadUsage],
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

function describe(secret: SecretWithAgents, withAgents: boolean): string {
  return [
    `Key: ${secret.key}`,
    ...(secret.description === ""
      ? []
      : [`Description: ${secret.description}`]),
    `Value: ${secret.valueSetAt === null ? "not entered yet" : "entered"}`,
    ...(withAgents
      ? [
          `Granted to: ${secret.agentSlugs.length === 0 ? "no agent" : secret.agentSlugs.join(", ")}`,
        ]
      : []),
  ].join("\n");
}

function resolveText(error: SecretResolveError): string {
  switch (error.type) {
    case "INVALID_ENV_NAME":
      return `${error.data.name} is not a valid environment variable name.`;
    case "SECRET_NOT_FOUND":
      return `No secret has the key ${error.data.key}. Use list_secrets to see your secrets.`;
    case "NOT_GRANTED":
      return `The secret ${error.data.key} is not granted to you. Ask the lead to grant it.`;
    case "NO_VALUE":
      return `The secret ${error.data.key} has no value yet. Ask the user to enter it in Settings > Secrets and to tell you when it is done.`;
  }
}

function secretFailure(error: SecretError): ToolExecutionResult {
  switch (error.type) {
    case "SECRET_NOT_FOUND":
      return failure(
        "No secret has that key. Use list_all_secrets to see the keys.",
      );
    case "KEY_TAKEN":
      return failure("Another secret already has that key.");
    case "AGENT_NOT_FOUND":
      return failure(
        "No agent has that slug. Use list_agents to see the slugs.",
      );
    case "INVALID_VALUE":
      return failure("The value is not valid.");
  }
}
