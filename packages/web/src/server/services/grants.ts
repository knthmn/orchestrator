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
import {
  integrationGrantTable,
  integrationTable,
} from "@/server/database/integration.schema";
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
  const recipient = { kind: "scope", id: scope.id, name: scope.name } as const;
  const secrets = await tx
    .select({ id: secretTable.id, name: secretTable.key })
    .from(secretGrantTable)
    .innerJoin(secretTable, eq(secretTable.id, secretGrantTable.secretId))
    .where(eq(secretGrantTable.scopeId, scope.id));
  const connections = await tx
    .select({
      id: integrationTable.id,
      name: integrationTable.name,
      level: integrationGrantTable.level,
    })
    .from(integrationGrantTable)
    .innerJoin(
      integrationTable,
      eq(integrationTable.id, integrationGrantTable.integrationId),
    )
    .where(eq(integrationGrantTable.scopeId, scope.id));
  for (const row of secrets) {
    await logGrant(tx, {
      resourceKind: "secret",
      resourceId: row.id,
      resourceName: row.name,
      recipient,
      change: "removed",
      actor,
    });
  }
  for (const row of connections) {
    await logGrant(tx, {
      resourceKind: "integration",
      resourceId: row.id,
      resourceName: row.name,
      recipient,
      change: "removed",
      level: row.level,
      actor,
    });
  }
}

type GrantHolder = {
  agentId: string | null;
  scopeId: string | null;
  level?: string | null;
};

async function logRemovedGrants(
  tx: Transaction,
  resource: { kind: GrantResourceKind; id: string; name: string },
  grants: GrantHolder[],
  actor: ScopeActor | null,
): Promise<void> {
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
  for (const grant of grants) {
    const recipient: GrantRecipientRef | undefined =
      grant.agentId === null
        ? scopes
            .filter((scope) => scope.id === grant.scopeId)
            .map((scope) => ({ kind: "scope" as const, ...scope }))[0]
        : agents
            .filter((agent) => agent.id === grant.agentId)
            .map((agent) => ({ kind: "agent" as const, ...agent }))[0];
    if (recipient === undefined) continue;
    await logGrant(tx, {
      resourceKind: resource.kind,
      resourceId: resource.id,
      resourceName: resource.name,
      recipient,
      change: "removed",
      level: grant.level ?? null,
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
  await logRemovedGrants(
    tx,
    { kind: "secret", id: secret.id, name: secret.key },
    grants,
    actor,
  );
}

export async function logRemovedIntegrationGrants(
  tx: Transaction,
  integration: { id: string; name: string },
  actor: ScopeActor | null,
): Promise<void> {
  const grants = await tx
    .select()
    .from(integrationGrantTable)
    .where(eq(integrationGrantTable.integrationId, integration.id));
  await logRemovedGrants(
    tx,
    { kind: "integration", id: integration.id, name: integration.name },
    grants,
    actor,
  );
}
