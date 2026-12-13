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
          ...(kind.kind === "github"
            ? [commandTool(deps, "gh"), commandTool(deps, "git")]
            : kind.kind === "notion"
              ? [commandTool(deps, "notion")]
              : []),
        ],
      }),
    ]),
  );
}

const commandDescriptions = {
  gh: "Run gh with literal args in your machine. Pass repository as owner/repo to set GH_REPO, and optionally cwd. Returns exitCode, stdout and stderr.",
  git: "Run Git with literal args in the required agent-machine cwd. Pass repository as owner/repo for HTTPS credentials; the checkout or remote selects the actual destination. Returns exitCode, stdout and stderr.",
  notion:
    'Supports pages get PAGE_ID and api v1/... with -X METHOD and -d inline JSON. Example: ["api","v1/search","-X","POST","-d","{}"].',
};

function commandTool(deps: Deps, client: "gh" | "git" | "notion") {
  const github = client !== "notion";
  const common =
    "Call with {} to discover the effective connection. Execution requires connectionId and a command grant for that connection on your scope or an ancestor grant that includes child scopes.";
  return defineTool({
    name: github ? `github_${client}` : "notion_command",
    description: `${common} ${commandDescriptions[client]}`,
    parameters: Type.Object(
      {
        connectionId: Type.Optional(Type.String({ format: "uuid" })),
        args: Type.Optional(
          Type.Array(Type.String({ maxLength: github ? 32768 : 8192 }), {
            minItems: github ? 0 : 2,
            maxItems: github ? 256 : 40,
          }),
        ),
        ...(github
          ? {
              repository: Type.Optional(
                Type.String({
                  maxLength: 140,
                  description:
                    "GitHub repository, as owner/repo. Required to execute.",
                }),
              ),
              cwd: Type.Optional(
                Type.String({
                  maxLength: 4096,
                  description:
                    client === "git"
                      ? "Absolute directory in your agent machine. Required to execute Git."
                      : "Absolute directory in your agent machine. Defaults to the current working directory.",
                }),
              ),
            }
          : {}),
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
        client,
        {
          ...(args.args !== undefined && { args: args.args }),
          ...(args.connectionId !== undefined && {
            connectionId: args.connectionId,
          }),
          ...(typeof args.repository === "string" && {
            repository: args.repository,
          }),
          ...(typeof args.cwd === "string" && { cwd: args.cwd }),
        },
        api.env,
        context,
      );
      if (result.isErr()) return failure(result.error);
      return typeof result.value === "string"
        ? text(result.value)
        : json(result.value);
    },
  });
}
