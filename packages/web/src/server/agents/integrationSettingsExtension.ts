import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { Type } from "typebox";

import {
  CONFIG_ROWS_MAX,
  CONFIG_VALUE_MAX_LENGTH,
  ConfigInput,
  type ConfigProblem,
} from "@/definitions/integration.defn";
import type { Cradle } from "@/server/cradle";
import type { SettingsError } from "@/server/services/IntegrationService";

import { sessionAgent } from "./sessionAgent";
import { failure, json } from "./toolResults";

export function createIntegrationSettingsExtension(
  deps: Pick<Cradle, "agents" | "integrations">,
) {
  const target = {
    kind: Type.String({
      minLength: 1,
      maxLength: 64,
      description: "Integration kind, such as notion.",
    }),
    scope: Type.Optional(
      Type.String({
        minLength: 1,
        maxLength: 64,
        description:
          "Scope slug. Defaults to your own scope. The scope must own the integration, not inherit it.",
      }),
    ),
  };
  return defineExtension({
    name: "integration-settings",
    tools: [
      defineTool({
        name: "get_integration_settings",
        description:
          "Read the marked settings of a scope-owned integration you manage. Returns entries with stored IDs and display names.",
        parameters: Type.Object(target),
        replay: "safe",
        execute: async ({ kind, scope }, api, context) => {
          const agent = await sessionAgent(deps.agents, api, context);
          if (agent === undefined)
            return failure("This session is not an agent's desk.");
          const result = await deps.integrations.readManagerSettings(
            agent,
            kind,
            scope,
          );
          return result.isOk()
            ? json(result.value)
            : failure(settingsErrorMessage(result.error));
        },
      }),
      defineTool({
        name: "set_integration_settings",
        description:
          "Replace the entries for each marked setting supplied on a scope-owned integration you manage. Omit a setting to keep it, or pass an empty list to clear it. For Notion, settings takes parentRelations with entries like { database: '<database ID or URL>', property: 'Projects' }; IDs also work.",
        parameters: Type.Object(
          {
            ...target,
            settings: Type.Record(
              Type.String({ maxLength: 64 }),
              Type.Array(
                Type.Record(
                  Type.String({ maxLength: 64 }),
                  Type.String({ maxLength: CONFIG_VALUE_MAX_LENGTH }),
                ),
                { maxItems: CONFIG_ROWS_MAX },
              ),
            ),
          },
          { additionalProperties: false },
        ),
        replay: "unsafe",
        execute: async ({ kind, scope, settings }, api, context) => {
          const agent = await sessionAgent(deps.agents, api, context);
          if (agent === undefined)
            return failure("This session is not an agent's desk.");
          const config = ConfigInput.safeParse(settings);
          if (!config.success)
            return failure(
              "Settings must map setting names to lists of entries with text values.",
            );
          const result = await deps.integrations.writeManagerSettings(
            agent,
            kind,
            scope,
            config.data,
          );
          return result.isOk()
            ? json(result.value)
            : failure(settingsErrorMessage(result.error));
        },
      }),
    ],
  });
}

function configProblemMessage({
  field,
  row,
  column,
  message,
}: ConfigProblem): string {
  const location = [
    field,
    row === undefined ? undefined : `entry ${String(row + 1)}`,
    column,
  ]
    .filter((part) => part !== undefined)
    .join(", ");
  return location === "" ? message : `${location}: ${message}`;
}

function settingsErrorMessage(error: SettingsError): string {
  switch (error.type) {
    case "SETTINGS_FORBIDDEN":
      return "You can only access integration settings in scopes you manage.";
    case "SCOPE_NOT_FOUND":
      return "No scope has that slug.";
    case "UNKNOWN_KIND":
      return "There is no integration kind with that name.";
    case "INTEGRATION_NOT_FOUND":
      return "This scope does not own an integration of that kind.";
    case "INHERITED_INTEGRATION":
      return `This scope inherits the integration from @${error.scope}. Only a manager of that scope can change its settings.`;
    case "CONFIG_INVALID":
      return configProblemMessage(error.data);
    case "INTEGRATION_CHANGED":
      return "The integration changed while you were saving. Read its settings again before retrying.";
    default:
      return "The integration settings could not be saved.";
  }
}
