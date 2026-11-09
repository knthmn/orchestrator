import {
  defineExtension,
  defineTool,
  type Extension,
} from "@earendil-works/pi-durable";

import type { Cradle } from "@/server/cradle";
import { toolName } from "@/server/integrations/kinds";

import { sessionAgent } from "./sessionAgent";
import { failure, json } from "./toolResults";

type Deps = Pick<Cradle, "agents" | "integrations" | "integrationKinds">;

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
        tools: kind.tools.map((tool) =>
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
              return called.isOk() ? json(called.value) : failure(called.error);
            },
          }),
        ),
      }),
    ]),
  );
}
