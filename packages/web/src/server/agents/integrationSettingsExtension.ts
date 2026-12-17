import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { Type } from "typebox";

import {
  CONFIG_ROWS_MAX,
  CONFIG_VALUE_MAX_LENGTH,
  ConfigInput,
  type ConfigProblem,
} from "@/definitions/integration.defn";
import type { Cradle } from "@/server/cradle";
import { CONNECTION_MAX_LENGTH } from "@/server/services/connectionChoice";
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
    connection: Type.Optional(
      Type.String({
        maxLength: CONNECTION_MAX_LENGTH,
        description:
          "The connection name or ID. Required when your scope has several connections of the kind.",
      }),
    ),
  };
  return defineExtension({
    name: "integration-settings",
    tools: [
      defineTool({
        name: "get_integration_settings",
        description:
          "Read the marked settings of a scope connection of a kind; you must manage your scope. Returns entries with stored IDs and display names.",
        parameters: Type.Object(target),
        replay: "safe",
        execute: async ({ kind, connection }, api, context) => {
          const agent = await sessionAgent(deps.agents, api, context);
          if (agent === undefined)
            return failure("This session is not an agent's desk.");
          const result = await deps.integrations.readManagerSettings(
            agent,
            kind,
            connection,
          );
          return result.isOk()
            ? json(result.value)
            : failure(settingsErrorMessage(result.error));
        },
      }),
      defineTool({
        name: "set_integration_settings",
        description:
          "Replace the entries for each marked setting supplied on a scope connection of a kind; you must manage your scope. Omit a setting to keep it, or pass an empty list to clear it. For Notion, settings takes parentRelations with entries like { database: '<database ID or URL>', property: 'Projects' }; IDs also work.",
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
        execute: async ({ kind, connection, settings }, api, context) => {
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
            config.data,
            connection,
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
      return "You can only access integration settings of your scope if you manage it.";
    case "UNKNOWN_KIND":
      return "There is no integration kind with that name.";
    case "INTEGRATION_NOT_FOUND":
      return "Your scope has no connection of that kind.";
    case "CONNECTION_CHOICE":
      return error.data.message;
    case "CONFIG_INVALID":
      return configProblemMessage(error.data);
    case "INTEGRATION_CHANGED":
      return "The integration changed while you were saving. Read its settings again before retrying.";
    default:
      return "The integration settings could not be saved.";
  }
}
