import { eq, inArray } from "drizzle-orm";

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
import { secretGrantTable, secretTable } from "@/server/database/secret.schema";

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

export async function logRemovedScopeGrants(
  tx: Transaction,
  scope: { id: string; name: string },
  actor: ScopeActor | null,
): Promise<void> {
  const rows = await tx
    .select({ secretId: secretTable.id, key: secretTable.key })
    .from(secretGrantTable)
    .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
    .where(eq(secretGrantTable.scopeId, scope.id));
  for (const row of rows) {
    await logGrant(tx, {
      resourceKind: "secret",
      resourceId: row.secretId,
      resourceName: row.key,
      recipient: { kind: "scope", id: scope.id, name: scope.name },
      change: "removed",
      actor,
    });
  }
}

export async function logRemovedSecretGrants(
  tx: Transaction,
  secret: { id: string; key: string },
  actor: ScopeActor | null,
): Promise<void> {
  const grants = await tx
    .select()
    .from(secretGrantTable)
    .where(eq(secretGrantTable.secretId, secret.id));
  const agentIds = grants.flatMap((grant) =>
    grant.agentId === null ? [] : [grant.agentId],
  );
  const scopeIds = grants.flatMap((grant) =>
    grant.scopeId === null ? [] : [grant.scopeId],
  );
  const agents =
    agentIds.length === 0
      ? []
      : await tx
          .select({ id: agentTable.id, name: agentTable.name })
          .from(agentTable)
          .where(inArray(agentTable.id, agentIds));
  const scopes =
    scopeIds.length === 0
      ? []
      : await tx
          .select({ id: scopeTable.id, name: scopeTable.name })
          .from(scopeTable)
          .where(inArray(scopeTable.id, scopeIds));
  const recipients: GrantRecipientRef[] = [
    ...agents.map((agent) => ({ kind: "agent" as const, ...agent })),
    ...scopes.map((scope) => ({ kind: "scope" as const, ...scope })),
  ];
  for (const recipient of recipients) {
    await logGrant(tx, {
      resourceKind: "secret",
      resourceId: secret.id,
      resourceName: secret.key,
      recipient,
      change: "removed",
      actor,
    });
  }
}
