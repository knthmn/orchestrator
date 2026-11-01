import { randomUUID } from "node:crypto";

import type { Context } from "@earendil-works/chord";
import { Type } from "@earendil-works/pi-ai";
import {
  defineExtension,
  defineTool,
  type Extension,
  section,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import type * as z from "zod";

import {
  AGENT_INSTRUCTIONS_MAX_LENGTH,
  AGENT_NAME_MAX_LENGTH,
  AGENT_ROLE_MAX_LENGTH,
  AgentCreateInput,
  AgentChanges,
  LEAD_SLUG,
} from "@/definitions/agent.defn";
import { ModelTierName } from "@/definitions/modelTier.defn";
import { createSubagentExtension } from "@/server/agents/subagentExtension";
import type { Cradle } from "@/server/cradle";
import type {
  AgentError,
  AgentRow,
  AgentService,
} from "@/server/services/AgentService";

import { createMemoryExtension, MEMORY_WRITE_TOOLS } from "./memoryExtension";
import { createSecretsExtensions } from "./secretsExtension";
import { sessionAgent } from "./sessionAgent";
import { failure, json } from "./toolResults";
import { createTriggersExtension } from "./triggersExtension";

export type AgentExtensions = {
  agent: Extension;
  memory: Extension;
  lead: Extension;
  subagents: Extension;
  secrets: Extension;
  secretsLead: Extension;
  triggers: Extension;
};

type Deps = Pick<Cradle, "agents" | "memory" | "secrets" | "triggers">;

const TierSchema = Type.Union(
  ModelTierName.options.map((tier) => Type.Literal(tier)),
);

export function createAgentExtensions(deps: Deps): AgentExtensions {
  const agents = (): AgentService => deps.agents;

  const self = (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | undefined> => sessionAgent(agents(), read, context);

  const identity = section("agent", async (input, context) => {
    const agent = await self(input.read, context);
    if (agent === undefined) return undefined;
    return [
      `You are ${agent.name} (@${agent.slug})${agent.role === "" ? "" : `, ${agent.role}`}. You are an agent in a team of agents and people.`,
      "Messages to you land on your desk, this conversation, and you answer them here.",
      agent.instructions === "" ? "" : `\n${agent.instructions}`,
    ]
      .filter((line) => line !== "")
      .join("\n");
  });

  const agentRef = Type.String({
    description: "The agent's slug, for example web-dev",
  });

  const listAgents = defineTool({
    name: "list_agents",
    description:
      "List the agents of the team with their slug, name, role, model tier, and whether they are archived.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async () => {
      return json((await agents().listAll()).map(summary));
    },
  });

  const createAgent = defineTool({
    name: "create_agent",
    description:
      "Create a new agent with its own desk and machine. It gets a slug made from its name.",
    parameters: Type.Object({
      name: Type.String({ minLength: 1, maxLength: AGENT_NAME_MAX_LENGTH }),
      role: Type.String({ maxLength: AGENT_ROLE_MAX_LENGTH }),
      instructions: Type.String({ maxLength: AGENT_INSTRUCTIONS_MAX_LENGTH }),
      tier: TierSchema,
    }),
    replay: "safe",
    execute: async (args, api, context) => {
      const input = AgentCreateInput.safeParse(args);
      if (!input.success) return invalidInput(input.error);
      const id = await api.memo("agentId", randomUUID(), context);
      const created = await agents().create(input.data, { id });
      return created.isOk()
        ? json(summary(created.value))
        : agentFailure(created.error);
    },
  });

  const updateAgent = defineTool({
    name: "update_agent",
    description:
      "Change an agent's name, role, instructions or model tier. Fields you leave out stay as they are. The slug never changes.",
    parameters: Type.Object({
      agent: agentRef,
      name: Type.Optional(
        Type.String({ minLength: 1, maxLength: AGENT_NAME_MAX_LENGTH }),
      ),
      role: Type.Optional(Type.String({ maxLength: AGENT_ROLE_MAX_LENGTH })),
      instructions: Type.Optional(
        Type.String({ maxLength: AGENT_INSTRUCTIONS_MAX_LENGTH }),
      ),
      tier: Type.Optional(TierSchema),
    }),
    replay: "safe",
    execute: async (args) => {
      const { agent: slug, ...fields } = args;
      const changes = AgentChanges.safeParse(fields);
      if (!changes.success) return invalidInput(changes.error);
      const agent = await agents().getBySlug(slug);
      if (agent.isErr()) return agentFailure(agent.error);
      const updated = await agents().update(agent.value.id, changes.data);
      return updated.isOk()
        ? json(summary(updated.value))
        : agentFailure(updated.error);
    },
  });

  const archiveAgent = defineTool({
    name: "archive_agent",
    description:
      "Archive an agent: stop its current answer, close its desk and stop its machine. Its history stays, and messages to it are refused until it is revived. You cannot archive yourself.",
    parameters: Type.Object({ agent: agentRef }),
    replay: "safe",
    execute: async (args) => {
      const agent = await agents().getBySlug(args.agent);
      if (agent.isErr()) return agentFailure(agent.error);
      const archived = await agents().archive(agent.value.id);
      return archived.isOk()
        ? json(summary(archived.value))
        : agentFailure(archived.error);
    },
  });

  const reviveAgent = defineTool({
    name: "revive_agent",
    description:
      "Revive an archived agent. It continues on its desk with its history and machine.",
    parameters: Type.Object({ agent: agentRef }),
    replay: "safe",
    execute: async (args) => {
      const agent = await agents().getBySlug(args.agent);
      if (agent.isErr()) return agentFailure(agent.error);
      const revived = await agents().revive(agent.value.id);
      return revived.isOk()
        ? json(summary(revived.value))
        : agentFailure(revived.error);
    },
  });

  const agentExtension = defineExtension({
    name: "agent",
    sections: [identity],
  });
  const memoryExtension = createMemoryExtension(deps);
  const leadExtension = defineExtension({
    name: "agent-lead",
    tools: [listAgents, createAgent, updateAgent, archiveAgent, reviveAgent],
  });
  const triggers = createTriggersExtension(deps);
  const subagentExtension = createSubagentExtension({
    withheld: () => [
      agentExtension,
      leadExtension,
      secrets.secretsLead,
      triggers,
    ],
    withheldTools: () => MEMORY_WRITE_TOOLS,
  });
  const toolNames = [
    CodingTools,
    agentExtension,
    memoryExtension,
    leadExtension,
    subagentExtension,
    triggers,
  ].flatMap((extension) => (extension.tools ?? []).map((tool) => tool.name));
  const secrets = createSecretsExtensions(deps, toolNames);
  return {
    agent: agentExtension,
    memory: memoryExtension,
    lead: leadExtension,
    subagents: subagentExtension,
    triggers,
    ...secrets,
  };
}

function summary(agent: AgentRow) {
  return {
    slug: agent.slug,
    name: agent.name,
    role: agent.role,
    tier: agent.tier,
    state: agent.archivedAt === null ? "active" : "archived",
    ...(agent.slug === LEAD_SLUG ? { lead: true } : {}),
  };
}

function invalidInput(error: z.ZodError): ToolExecutionResult {
  return failure(
    `Invalid arguments: ${error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")}. A name and a role are one line.`,
  );
}

function agentFailure(error: AgentError): ToolExecutionResult {
  switch (error.type) {
    case "AGENT_NOT_FOUND":
      return failure(
        "No agent has that slug. Use list_agents to see the slugs.",
      );
    case "NAME_TAKEN":
      return failure("Another agent already has that name.");
    case "LEAD_IS_PERMANENT":
      return failure("The lead cannot be archived.");
    case "AGENT_ARCHIVED":
      return failure("The agent is archived. Revive it first.");
  }
}
