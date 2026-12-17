import { eq } from "drizzle-orm";

import type {
  GrantChange,
  GrantRecipient,
  GrantRecipientRef,
  GrantResourceKind,
} from "@/definitions/grant.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { grantEventTable } from "@/server/database/grant.schema";
import { scopeTable } from "@/server/database/scope.schema";

import { administers } from "./scopeAuthority";

export type GrantAuthorityError =
  | { type: "GRANT_FORBIDDEN" }
  | { type: "RECIPIENT_NOT_FOUND" };

export async function mayGrant(
  tx: Transaction,
  actor: ScopeActor,
): Promise<boolean> {
  if (actor.kind === "person") return true;
  const [caller] = await tx
    .select({
      administrator: agentTable.administrator,
      archivedAt: agentTable.archivedAt,
    })
    .from(agentTable)
    .where(eq(agentTable.id, actor.id))
    .for("share");
  return caller !== undefined && administers(caller);
}

export async function recipientRef(
  tx: Transaction,
  recipient: GrantRecipient,
): Promise<GrantRecipientRef | undefined> {
  if (recipient.kind === "agent") {
    const [agent] = await tx
      .select({ id: agentTable.id, name: agentTable.name })
      .from(agentTable)
      .where(eq(agentTable.id, recipient.id))
      .for("share");
    return agent === undefined ? undefined : { kind: "agent", ...agent };
  }
  const [scope] = await tx
    .select({ id: scopeTable.id, name: scopeTable.name })
    .from(scopeTable)
    .where(eq(scopeTable.id, recipient.id))
    .for("share");
  return scope === undefined ? undefined : { kind: "scope", ...scope };
}

export async function logGrant(
  tx: Transaction,
  event: {
    resourceKind: GrantResourceKind;
    resourceId: string;
    resourceName: string;
    recipient: GrantRecipientRef;
    change: GrantChange;
    level?: string | null;
    actor: ScopeActor | null;
  },
): Promise<void> {
  await tx
    .insert(grantEventTable)
    .values({ ...event, level: event.level ?? null });
}
