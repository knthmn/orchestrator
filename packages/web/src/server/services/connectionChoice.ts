import { and, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  freeConnectionName as freeName,
  INTEGRATION_FIELD_MAX_LENGTH,
} from "@/definitions/integration.defn";
import type { Transaction } from "@/server/database/database";
import { integrationTable } from "@/server/database/integration.schema";

export type ConnectionMode = "native" | "command" | "object";

export const CONNECTION_MAX_LENGTH = INTEGRATION_FIELD_MAX_LENGTH;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Named = { id: string; name: string };

export function matchesConnection(connection: Named, requested: string) {
  const wanted = requested.trim().toLowerCase();
  if (wanted === "") return false;
  return UUID.test(wanted)
    ? connection.id.toLowerCase() === wanted
    : connection.name.toLowerCase() === wanted;
}

export function connectionList(connections: Named[]): string {
  return connections
    .map((connection) => `${connection.name} (${connection.id})`)
    .join(", ");
}

export function chooseConnection<T extends Named>(
  eligible: T[],
  requested: string | undefined,
  service: string,
  unauthorized: Named[] = [],
): Result<T, string> {
  const none = `No ${service} connection is available to you. Ask the user to add one in Settings > Integrations.`;
  if (requested === undefined) {
    const [only] = eligible;
    if (only === undefined)
      return err(
        unauthorized.length === 0
          ? none
          : `No ${service} connection has command access for your scope. Ask the user to grant it in Settings > Integrations.`,
      );
    if (eligible.length === 1) return ok(only);
    return err(
      `Several ${service} connections are available. Pass connection as one of: ${connectionList(eligible)}.`,
    );
  }
  const wanted = requested.trim();
  const lower = wanted.toLowerCase();
  const isId = UUID.test(wanted);
  const byId = isId
    ? eligible.find((connection) => connection.id.toLowerCase() === lower)
    : undefined;
  if (byId !== undefined) return ok(byId);
  const byName =
    isId || wanted === ""
      ? []
      : eligible.filter(
          (connection) => connection.name.toLowerCase() === lower,
        );
  const [match] = byName;
  if (match !== undefined && byName.length === 1) return ok(match);
  if (byName.length > 1)
    return err(
      `Several ${service} connections are named ${wanted}. Pass connection as one of these IDs: ${connectionList(byName)}.`,
    );
  const denied = unauthorized.find((connection) =>
    isId
      ? connection.id.toLowerCase() === lower
      : connection.name.toLowerCase() === lower,
  );
  const reason =
    denied === undefined
      ? wanted === ""
        ? `connection is empty; pass a name or ID, or leave it out.`
        : `No ${service} connection named or with ID ${wanted} is available to you.`
      : `${denied.name} has no command access for your scope.`;
  return err(
    eligible.length === 0
      ? `${reason} ${none}`
      : `${reason} Pass connection as one of: ${connectionList(eligible)}.`,
  );
}

export async function freeConnectionName(
  database: Pick<Transaction, "select">,
  scopeId: string,
  kind: string,
  base: string,
): Promise<string> {
  const rows = await database
    .select({ name: integrationTable.name })
    .from(integrationTable)
    .where(
      and(
        eq(integrationTable.scopeId, scopeId),
        eq(integrationTable.kind, kind),
      ),
    );
  return freeName(
    rows.map((row) => row.name),
    base,
  );
}
