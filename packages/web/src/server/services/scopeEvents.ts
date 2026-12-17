import { randomUUID } from "node:crypto";

import {
  OrganizationEventChange,
  ScopeActor,
  ScopeEventChange,
} from "@/definitions/scope.defn";
import type { Transaction } from "@/server/database/database";
import { organizationEventTable } from "@/server/database/organization.schema";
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

export async function recordOrganizationEvent(
  tx: Transaction,
  actor: ScopeActor,
  change: OrganizationEventChange,
) {
  await tx.insert(organizationEventTable).values({
    id: randomUUID(),
    actor: ScopeActor.parse(actor),
    change: OrganizationEventChange.parse(change),
  });
}
