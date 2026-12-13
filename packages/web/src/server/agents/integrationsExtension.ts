import {
  defineExtension,
  defineTool,
  ROOT_CONVERSATION_ID,
  type Extension,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";

import type { Cradle } from "@/server/cradle";
import { toolName } from "@/server/integrations/kinds";
import {
  runIntegrationCommand,
  type CommandDeps,
} from "@/server/services/integrationCommands";

import { sessionAgent } from "./sessionAgent";
import { failure, json, text } from "./toolResults";

type Deps = CommandDeps &
  Pick<Cradle, "agents" | "integrations" | "integrationKinds">;

function integrationExtensionName(kind: string): string {
  return `integration-${kind}`;
}

export function createIntegrationExtensions(
  deps: Deps,
): Map<string, Extension> {
  return new Map(
    deps.integrationKinds.map((kind) => [
      kind.kind,
      defineExtension({
        name: integrationExtensionName(kind.kind),
        tools: [
          ...kind.tools.map((tool) =>
            defineTool({
              name: toolName(kind.kind, tool.name),
              description: `${tool.description} Uses the ${kind.name} integration of your scope. Do not add your name yourself: the tool adds it where the service needs it.`,
              parameters: tool.parameters,
              replay: "unsafe",
              execute: async (args, api, context) => {
                const agent = await sessionAgent(deps.agents, api, context);
                if (agent === undefined) {
                  return failure("This session is not an agent's desk.");
                }
                const called = await deps.integrations.callTool(
                  agent,
                  kind.kind,
                  tool.name,
                  args as Record<string, unknown>,
                );
                return called.isOk()
                  ? json(called.value)
                  : failure(called.error);
              },
            }),
          ),
          ...(kind.kind === "github" || kind.kind === "notion"
            ? [commandTool(deps, kind.kind)]
            : []),
        ],
      }),
    ]),
  );
}

function commandTool(deps: Deps, kind: "github" | "notion") {
  return defineTool({
    name: `${kind}_command`,
    description: `Call without parameters to discover the effective connection. To run in your machine, provide its connectionId and client args. Command access must be granted for that connection on your scope or one of its ancestors. Grants for a different connection do not apply. ${kind === "github" ? "Supply owner/repo as repository. Supports release list, repo view, issue/pr list or view NUMBER, and api repos/OWNER/REPO/... with -X METHOD and -f key=value. App-backed api calls require permission matching the endpoint and method, e.g. contents:read for releases or issues:write for creating issues." : 'Supports pages get PAGE_ID and api v1/... with -X METHOD and -d inline JSON. Example: ["api","v1/search","-X","POST","-d","{}"].'}`,
    parameters: Type.Object(
      {
        connectionId: Type.Optional(Type.String({ format: "uuid" })),
        args: Type.Optional(
          Type.Array(Type.String({ maxLength: 8192 }), {
            minItems: 2,
            maxItems: 40,
          }),
        ),
        permission: Type.Optional(
          Type.String({
            maxLength: 32,
            description:
              "GitHub REST API only: permission:read or permission:write for the requested repository.",
          }),
        ),
        repository: Type.Optional(
          Type.String({
            maxLength: 140,
            description: "GitHub only, as owner/repo.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const agent =
        api.conversationId === ROOT_CONVERSATION_ID
          ? await sessionAgent(deps.agents, api, context)
          : undefined;
      const result = await runIntegrationCommand(
        deps,
        agent?.id,
        kind,
        args,
        api.env,
        context,
      );
      return result.isOk() ? text(result.value) : failure(result.error);
    },
  });
}
