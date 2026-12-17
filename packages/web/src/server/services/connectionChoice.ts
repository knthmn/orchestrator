import { and, eq } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { Transaction } from "@/server/database/database";
import { integrationTable } from "@/server/database/integration.schema";

export type ConnectionMode = "native" | "command" | "object";

export const CONNECTION_MAX_LENGTH = 200;

type Named = { id: string; name: string };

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
  if (requested === undefined || requested.trim() === "") {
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
  const byId = eligible.find((connection) => connection.id === wanted);
  if (byId !== undefined) return ok(byId);
  const lower = wanted.toLowerCase();
  const byName = eligible.filter(
    (connection) => connection.name.toLowerCase() === lower,
  );
  const [match] = byName;
  if (match !== undefined && byName.length === 1) return ok(match);
  if (byName.length > 1)
    return err(
      `Several ${service} connections are named ${wanted}. Pass connection as one of these IDs: ${connectionList(byName)}.`,
    );
  const denied = unauthorized.find(
    (connection) =>
      connection.id === wanted || connection.name.toLowerCase() === lower,
  );
  const reason =
    denied === undefined
      ? `No ${service} connection named or with ID ${wanted} is available to you.`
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
  const taken = new Set(rows.map((row) => row.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let number = 2; ; number++) {
    const name = `${base} ${String(number)}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}
