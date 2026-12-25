import { asc, eq, inArray } from "drizzle-orm";

import type { ScopeActor } from "@/definitions/scope.defn";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";

export function managesLocal(
  agent: { managesScope: boolean; scopeId: string; archivedAt?: Date | null },
  scopeId: string,
): boolean {
  return (
    agent.managesScope &&
    agent.scopeId === scopeId &&
    (agent.archivedAt ?? null) === null
  );
}

export async function hasScopeAuthority(
  tx: Transaction,
  actor: ScopeActor | undefined,
  scopeId: string,
  target?: { managesScope: boolean; administrator: boolean },
) {
  if (actor?.kind !== "agent") return true;
  const [caller] = await tx
    .select()
    .from(agentTable)
    .where(eq(agentTable.id, actor.id))
    .for("share");
  if (caller === undefined) return false;
  if (administers(caller)) return target?.administrator !== true;
  if (target !== undefined && (target.managesScope || target.administrator))
    return false;
  return managesLocal(caller, scopeId);
}

export function administers(agent: {
  administrator: boolean;
  archivedAt?: Date | null;
}): boolean {
  return agent.administrator && (agent.archivedAt ?? null) === null;
}

export async function hasAdministration(
  tx: Transaction,
  actor: ScopeActor,
): Promise<boolean> {
  if (actor.kind !== "agent") return true;
  const [caller] = await tx
    .select()
    .from(agentTable)
    .where(eq(agentTable.id, actor.id))
    .for("share");
  return caller !== undefined && administers(caller);
}

export async function lockScopeAgents(
  tx: Transaction,
  actor: ScopeActor | undefined,
  targetId?: string | null,
) {
  const ids = [
    ...(actor?.kind === "agent" ? [actor.id] : []),
    ...(targetId == null ? [] : [targetId]),
  ];
  if (ids.length === 0) return;
  await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(inArray(agentTable.id, ids))
    .orderBy(asc(agentTable.id))
    .for("update");
}
