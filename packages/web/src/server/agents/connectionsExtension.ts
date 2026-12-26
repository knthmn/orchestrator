import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  defineTool,
  type Extension,
  section,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

import type { AgentOrScopeRecipient } from "@/definitions/grant.defn";
import {
  type IntegrationDto,
  OBJECT_OWNERS_PAGE_SIZE,
} from "@/definitions/integration.defn";
import type { Cradle } from "@/server/cradle";
import type { AgentRow } from "@/server/services/AgentService";
import { CONNECTION_MAX_LENGTH } from "@/server/services/connectionChoice";
import type {
  IntegrationGrantError,
  UsableConnection,
} from "@/server/services/IntegrationService";
import { administers } from "@/server/services/scopeAuthority";
import { sharedEnv } from "@/shared-env";

import { actorText, agentTokens } from "./agentIdentity";
import { sessionAgent } from "./sessionAgent";
import { failure, json, notAdministrator, text } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "integrations" | "scopes">;

export function createConnectionsExtensions(deps: Deps): {
  connections: Extension;
  connectionsAdminister: Extension;
} {
  const notDesk = failure("This session is not an agent's desk.");

  const administrator = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | ToolExecutionResult> => {
    const agent = await sessionAgent(deps.agents, read, context);
    if (agent === undefined) return notDesk;
    if (!administers(agent))
      return failure(
        "Only administrators and people grant connections. Ask the user to grant it in Settings > Integrations.",
      );
    return agent;
  };

  const recipient = async (args: {
    agent?: string | undefined;
    scope?: string | undefined;
  }): Promise<AgentOrScopeRecipient | ToolExecutionResult> => {
    if ((args.agent === undefined) === (args.scope === undefined))
      return failure("Give exactly one of agent or scope.");
    if (args.agent !== undefined) {
      const agent = await deps.agents.resolve(args.agent);
      return agent.isOk()
        ? { kind: "agent", id: agent.value.id }
        : failure(
            `No agent has the address ${args.agent}. Use list_agents to find the agent.`,
          );
    }
    const scope = await deps.scopes.getBySlug(args.scope ?? "");
    return scope.isOk()
      ? { kind: "scope", id: scope.value.id }
      : failure(
          `No scope has the slug ${args.scope}. Use list_scopes to see the slugs.`,
        );
  };

  const listOwn = defineTool({
    name: "list_connections",
    description:
      "List the integration connections you can use: name, ID, service, whether you can run commands with it, and whether the grant names you or your scope.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const agent = await sessionAgent(deps.agents, api, context);
      if (agent === undefined) return notDesk;
      const usable = await deps.integrations.usable({
        kind: "agent",
        id: agent.id,
      });
      return text(
        usable.length === 0
          ? "No connections are granted to you or your scope."
          : usable
              .map((connection) => describeUsable(deps, connection))
              .join("\n\n"),
      );
    },
  });

  const connectionParameter = Type.String({
    minLength: 1,
    maxLength: CONNECTION_MAX_LENGTH,
    description: "The connection's name or ID.",
  });
  const recipientParameters = {
    agent: Type.Optional(
      Type.String({ description: "The agent's address, for example #9a058e." }),
    ),
    scope: Type.Optional(
      Type.String({ description: "The scope's slug, for example web-app." }),
    ),
  };

  const grant = defineTool({
    name: "grant_connection",
    description:
      "Grant an integration connection to an agent or a whole scope. Level native allows its native tools; command also allows its command tool, which puts the credential in the machine. Granting again changes the level. A scope grant covers agents that join later. Grant only on a person's request.",
    parameters: Type.Object({
      connection: connectionParameter,
      ...recipientParameters,
      level: Type.Union([Type.Literal("native"), Type.Literal("command")]),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const target = await recipient(args);
      if (!isRecipient(target)) return target;
      const found = await deps.integrations.find(args.connection);
      if (found.isErr()) return grantFailure(found.error);
      const changed = await deps.integrations.grant(
        found.value.id,
        [target],
        args.level,
        actorOf(agent),
      );
      return changed.isErr()
        ? grantFailure(changed.error)
        : text(await describeGrants(deps, changed.value.id));
    },
  });

  const revoke = defineTool({
    name: "revoke_connection",
    description:
      "Revoke an integration connection from an agent or a scope. Their next call can no longer use it; it cannot recall credentials already used in commands.",
    parameters: Type.Object({
      connection: connectionParameter,
      ...recipientParameters,
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const agent = await administrator(api, context);
      if (!("administrator" in agent)) return agent;
      const target = await recipient(args);
      if (!isRecipient(target)) return target;
      const found = await deps.integrations.find(args.connection);
      if (found.isErr()) return grantFailure(found.error);
      const changed = await deps.integrations.revoke(
        found.value.id,
        target,
        actorOf(agent),
      );
      return changed.isErr()
        ? grantFailure(changed.error)
        : text(await describeGrants(deps, changed.value.id));
    },
  });

  const setEventAgent = defineTool({
    name: "set_event_agent",
    description:
      "Set or clear a connection's event agent, which gets its inbound events that no owner takes. Give agent as an address, or leave it out to clear it. Change it only on a person's request.",
    parameters: Type.Object({
      connection: connectionParameter,
      agent: Type.Optional(
        Type.String({
          description: "The agent's address, for example #9a058e.",
        }),
      ),
    }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await deps.integrations.find(args.connection);
      if (found.isErr()) return grantFailure(found.error);
      let agentId: string | null = null;
      if (args.agent !== undefined) {
        const agent = await deps.agents.resolve(args.agent);
        if (agent.isErr())
          return failure(
            `No agent has the address ${args.agent}. Use list_agents to find the agent.`,
          );
        agentId = agent.value.id;
      }
      const changed = await deps.integrations.setEventAgent(
        found.value.id,
        agentId,
        actorOf(caller),
      );
      if (changed.isOk()) {
        const tokens = await agentTokens(deps);
        return text(
          agentId === null
            ? `${found.value.name} has no event agent now.`
            : `${tokens.get(agentId) ?? args.agent ?? ""} is now the event agent of ${found.value.name}.`,
        );
      }
      switch (changed.error.type) {
        case "AGENT_ARCHIVED":
          return failure("That agent is archived. Choose an active agent.");
        case "AGENT_NOT_FOUND":
          return failure("No agent has that address.");
        case "NOT_ADMINISTRATOR":
          return notAdministrator;
        default:
          return failure("The connection no longer exists.");
      }
    },
  });

  const listOwners = defineTool({
    name: "list_object_owners",
    description: `List the external objects that agents own on a connection, ${String(OBJECT_OWNERS_PAGE_SIZE)} per page, with each owner and whether routing skips it.`,
    parameters: Type.Object({
      connection: connectionParameter,
      search: Type.Optional(
        Type.String({
          maxLength: 200,
          description: "Only objects whose reference contains this text.",
        }),
      ),
      page: Type.Optional(Type.Integer({ minimum: 1, maximum: 1000000 })),
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await deps.integrations.find(args.connection);
      if (found.isErr()) return grantFailure(found.error);
      const page = await deps.integrations.objects(found.value, {
        page: args.page ?? 1,
        search: args.search?.trim() ?? "",
        scopeIds: [],
      });
      const tokens = await agentTokens(deps);
      return json({
        total: page.total,
        objects: page.objects.map((object) => ({
          object: object.objectRef,
          owner: tokens.get(object.owner.id) ?? object.owner.name,
          ...(object.owner.archived ? { owner_archived: true } : {}),
          ...(object.skipped ? { skipped_by_routing: true } : {}),
          owned_at: object.ownedAt.toISOString(),
        })),
      });
    },
  });

  const removeOwner = defineTool({
    name: "remove_object_owner",
    description:
      "Remove the owner of an external object on a connection. Its later events go to the owner of a container or the event agent, except events that only an exact owner takes. Remove only on a person's request.",
    parameters: Type.Object({
      connection: connectionParameter,
      object: Type.String({ minLength: 1 }),
    }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await deps.integrations.find(args.connection);
      if (found.isErr()) return grantFailure(found.error);
      const removed = await deps.integrations.removeObject(
        found.value.id,
        args.object,
        actorOf(caller),
      );
      if (removed.isErr()) return notAdministrator;
      return text(
        removed.value
          ? `Removed the owner of ${args.object}.`
          : `${args.object} has no owner on ${found.value.name}.`,
      );
    },
  });

  const usage = section(
    "connections",
    () =>
      "Use list_connections to see the integration connections you can use: those granted to you or to your scope. A person or an administrator grants connections.",
  );

  const manageUsage = section(
    "connections-administer",
    () =>
      "As an administrator, you can grant or revoke integration connections for agents or whole scopes with grant_connection and revoke_connection; list_all_grants shows every grant. You also set a connection's event agent with set_event_agent, and list and remove object owners of any connection with list_object_owners and remove_object_owner. Grant only when a person asks, and give command level only to agents that need the credential in their machine.",
  );

  return {
    connections: defineExtension({
      name: "connections",
      sections: [usage],
      tools: [listOwn],
    }),
    connectionsAdminister: defineExtension({
      name: "connections-administer",
      sections: [manageUsage],
      tools: [grant, revoke, setEventAgent, listOwners, removeOwner],
    }),
  };
}

export async function describeAllConnections(
  deps: Pick<Cradle, "agents" | "integrations" | "scopes">,
): Promise<string> {
  const [all, tokens] = await Promise.all([
    deps.integrations.list(sharedEnv.ORIGIN),
    agentTokens(deps),
  ]);
  return all.length === 0
    ? "No integration connections exist yet."
    : all
        .map((connection) => describeConnection(connection, tokens))
        .join("\n\n");
}

async function describeGrants(
  deps: Pick<Cradle, "agents" | "integrations" | "scopes">,
  id: string,
): Promise<string> {
  const [all, tokens] = await Promise.all([
    deps.integrations.list(sharedEnv.ORIGIN),
    agentTokens(deps),
  ]);
  const found = all.find((connection) => connection.id === id);
  return found === undefined ? "Updated." : describeConnection(found, tokens);
}

function describeConnection(
  connection: IntegrationDto,
  tokens: ReadonlyMap<string, string>,
): string {
  return [
    `Connection: ${connection.name} (${connection.id})`,
    `Service: ${connection.kindName}`,
    connection.grants.length === 0
      ? "Granted to: nobody"
      : `Granted to:\n${connection.grants
          .map(
            (grant) =>
              `- ${grant.recipient.kind} ${actorText(grant.recipient, tokens)}, ${grant.level}, by ${actorText(grant.grantedBy, tokens)} on ${grant.grantedAt.toISOString()}`,
          )
          .join("\n")}`,
  ].join("\n");
}

function describeUsable(
  deps: Pick<Cradle, "integrations">,
  connection: UsableConnection,
): string {
  return [
    `Connection: ${connection.name} (${connection.id})`,
    `Service: ${deps.integrations.kind(connection.kind)?.name ?? connection.kind}`,
    ...(connection.kind === "gitlab"
      ? [`Host: ${deps.integrations.allowedHosts(connection).join(", ")}`]
      : []),
    `Commands: ${connection.level === "command" ? "allowed" : "not allowed"}`,
    `Granted to: ${connection.via.map((via) => (via === "agent" ? "you" : "your scope")).join(" and ")}`,
  ].join("\n");
}

function actorOf(agent: AgentRow) {
  return {
    kind: "agent" as const,
    id: agent.id,
    name: agent.name,
    address: agent.address,
  };
}

function isRecipient(
  value: AgentOrScopeRecipient | ToolExecutionResult,
): value is AgentOrScopeRecipient {
  return "kind" in value && (value.kind === "agent" || value.kind === "scope");
}

function grantFailure(error: IntegrationGrantError): ToolExecutionResult {
  switch (error.type) {
    case "INTEGRATION_NOT_FOUND":
      return failure(
        "No connection has that name or ID. Use list_all_grants to see the connections.",
      );
    case "GRANT_FORBIDDEN":
      return failure(
        "Only administrators and people grant or revoke connections.",
      );
    case "RECIPIENT_NOT_FOUND":
      return failure("No agent or scope matches.");
    case "GRANT_NOT_FOUND":
      return failure("The connection is not granted to that agent or scope.");
    case "COMMAND_UNSUPPORTED":
      return failure(
        "This service has no command tool. Grant level native instead.",
      );
    case "NOT_ACCOUNT_OWNER":
      return failure(
        `Only ${error.data.owner}, who linked the account, can change its access.`,
      );
  }
}
