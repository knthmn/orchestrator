import { asc, eq, inArray } from "drizzle-orm";

import type { ScopeActor } from "@/definitions/scope.defn";
import { managesScope } from "@/lib/scopeTree";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";

export async function hasScopeAuthority(
  tx: Transaction,
  actor: ScopeActor | undefined,
  scopeId: string,
  strict: boolean,
  protectPeer = false,
) {
  if (actor?.kind !== "agent") return true;
  const [caller] = await tx
    .select()
    .from(agentTable)
    .where(eq(agentTable.id, actor.id))
    .for("share");
  if (caller === undefined || caller.archivedAt !== null) return false;
  if ((strict || protectPeer) && caller.scopeId === scopeId) return false;
  return managesScope(caller, await tx.select().from(scopeTable), scopeId);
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
