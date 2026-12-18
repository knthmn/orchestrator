import { randomUUID } from "node:crypto";

import { ScopeActor, ScopeEventChange } from "@/definitions/scope.defn";
import type { Transaction } from "@/server/database/database";
import { scopeEventTable } from "@/server/database/scopeEvent.schema";

export async function recordScopeEvent(
  tx: Transaction,
  scopeId: string,
  actor: ScopeActor,
  change: ScopeEventChange,
) {
  await tx.insert(scopeEventTable).values({
    id: randomUUID(),
    scopeId,
    actor: ScopeActor.parse(actor),
    change: ScopeEventChange.parse(change),
  });
}
