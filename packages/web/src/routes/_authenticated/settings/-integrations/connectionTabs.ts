import * as z from "zod";

import type { IntegrationDto } from "@/definitions/integration.defn";

export const connectionTabSchema = z.enum([
  "overview",
  "access",
  "routing",
  "events",
  "configuration",
]);
export type ConnectionTab = z.infer<typeof connectionTabSchema>;

export type ConnectionAction = "edit" | "delete" | "reset-signing-secret";

export function connectionTabs(integration: IntegrationDto): ConnectionTab[] {
  return connectionTabSchema.options.filter(
    (tab) =>
      (tab !== "routing" && tab !== "events") ||
      integration.account?.provider !== "generic",
  );
}
