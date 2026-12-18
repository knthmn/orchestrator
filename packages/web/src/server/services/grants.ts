import { and, desc, eq, inArray } from "drizzle-orm";

import type {
  GrantChange,
  GrantHistoryDto,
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
import { triggerTable } from "@/server/database/trigger.schema";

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
  if (recipient.kind === "trigger") {
    const [trigger] = await tx
      .select({ id: triggerTable.id, name: triggerTable.name })
      .from(triggerTable)
      .where(eq(triggerTable.id, recipient.id))
      .for("share");
    return trigger === undefined ? undefined : { kind: "trigger", ...trigger };
  }
  const [scope] = await tx
    .select({ id: scopeTable.id, name: scopeTable.name })
    .from(scopeTable)
    .where(eq(scopeTable.id, recipient.id))
    .for("share");
  return scope === undefined ? undefined : { kind: "scope", ...scope };
}

export async function lockGrantRecipient(
  tx: Transaction,
  grant:
    | {
        agentId: string | null;
        scopeId: string | null;
        triggerId?: string | null;
      }
    | undefined,
): Promise<GrantRecipientRef | undefined> {
  if (grant === undefined) return undefined;
  return recipientRef(
    tx,
    grant.agentId !== null
      ? { kind: "agent", id: grant.agentId }
      : grant.triggerId != null
        ? { kind: "trigger", id: grant.triggerId }
        : { kind: "scope", id: grant.scopeId ?? "" },
  );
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

export async function removeScopeGrants(
  tx: Transaction,
  scope: { id: string; name: string },
  actor: ScopeActor | null,
): Promise<void> {
  const recipient = { kind: "scope", id: scope.id, name: scope.name } as const;
  await tx
    .select({ id: scopeTable.id })
    .from(scopeTable)
    .where(eq(scopeTable.id, scope.id))
    .for("update");
  const secrets = await tx
    .delete(secretGrantTable)
    .where(eq(secretGrantTable.scopeId, scope.id))
    .returning({ resourceId: secretGrantTable.secretId });
  const connections = await tx
    .delete(integrationGrantTable)
    .where(eq(integrationGrantTable.scopeId, scope.id))
    .returning({
      resourceId: integrationGrantTable.integrationId,
      level: integrationGrantTable.level,
    });
  const secretNames = await names(
    tx,
    "secret",
    secrets.map((row) => row.resourceId),
  );
  const connectionNames = await names(
    tx,
    "integration",
    connections.map((row) => row.resourceId),
  );
  await logRemoved(tx, [
    ...secrets.map((row) => ({
      resourceKind: "secret" as const,
      resourceId: row.resourceId,
      resourceName: secretNames.get(row.resourceId) ?? "",
      recipient,
      level: null,
      actor,
    })),
    ...connections.map((row) => ({
      resourceKind: "integration" as const,
      resourceId: row.resourceId,
      resourceName: connectionNames.get(row.resourceId) ?? "",
      recipient,
      level: row.level,
      actor,
    })),
  ]);
}

export async function removeTriggerGrants(
  tx: Transaction,
  trigger: { id: string; name: string },
  actor: ScopeActor | null,
): Promise<void> {
  const recipient = {
    kind: "trigger",
    id: trigger.id,
    name: trigger.name,
  } as const;
  const secrets = await tx
    .delete(secretGrantTable)
    .where(eq(secretGrantTable.triggerId, trigger.id))
    .returning({ resourceId: secretGrantTable.secretId });
  const secretNames = await names(
    tx,
    "secret",
    secrets.map((row) => row.resourceId),
  );
  await logRemoved(
    tx,
    secrets.map((row) => ({
      resourceKind: "secret" as const,
      resourceId: row.resourceId,
      resourceName: secretNames.get(row.resourceId) ?? "",
      recipient,
      level: null,
      actor,
    })),
  );
}

async function names(
  tx: Transaction,
  kind: GrantResourceKind,
  ids: string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows =
    kind === "secret"
      ? await tx
          .select({ id: secretTable.id, name: secretTable.key })
          .from(secretTable)
          .where(inArray(secretTable.id, ids))
      : await tx
          .select({ id: integrationTable.id, name: integrationTable.name })
          .from(integrationTable)
          .where(inArray(integrationTable.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

type RemovedEvent = {
  resourceKind: GrantResourceKind;
  resourceId: string;
  resourceName: string;
  recipient: GrantRecipientRef;
  level: string | null;
  actor: ScopeActor | null;
};

const LOG_BATCH = 500;

async function logRemoved(
  tx: Transaction,
  events: RemovedEvent[],
): Promise<void> {
  for (let start = 0; start < events.length; start += LOG_BATCH) {
    await tx
      .insert(grantEventTable)
      .values(
        events
          .slice(start, start + LOG_BATCH)
          .map((event) => ({ ...event, change: "removed" as const })),
      );
  }
}

type GrantHolder = {
  agentId: string | null;
  scopeId: string | null;
  triggerId?: string | null;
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
  const agents = new Map(
    (agentIds.length === 0
      ? []
      : await tx
          .select({ id: agentTable.id, name: agentTable.name })
          .from(agentTable)
          .where(inArray(agentTable.id, agentIds))
    ).map((agent) => [agent.id, agent.name]),
  );
  const scopes = new Map(
    (scopeIds.length === 0
      ? []
      : await tx
          .select({ id: scopeTable.id, name: scopeTable.name })
          .from(scopeTable)
          .where(inArray(scopeTable.id, scopeIds))
    ).map((scope) => [scope.id, scope.name]),
  );
  const triggerIds = grants.flatMap((grant) =>
    grant.triggerId == null ? [] : [grant.triggerId],
  );
  const triggers = new Map(
    (triggerIds.length === 0
      ? []
      : await tx
          .select({ id: triggerTable.id, name: triggerTable.name })
          .from(triggerTable)
          .where(inArray(triggerTable.id, triggerIds))
    ).map((trigger) => [trigger.id, trigger.name]),
  );
  const recipientOf = (grant: GrantHolder): GrantRecipientRef | undefined => {
    if (grant.agentId !== null) {
      const name = agents.get(grant.agentId);
      return name === undefined
        ? undefined
        : { kind: "agent", id: grant.agentId, name };
    }
    if (grant.scopeId !== null) {
      const name = scopes.get(grant.scopeId);
      return name === undefined
        ? undefined
        : { kind: "scope", id: grant.scopeId, name };
    }
    if (grant.triggerId == null) return undefined;
    const name = triggers.get(grant.triggerId);
    return name === undefined
      ? undefined
      : { kind: "trigger", id: grant.triggerId, name };
  };
  await logRemoved(
    tx,
    grants.flatMap((grant) => {
      const recipient = recipientOf(grant);
      return recipient === undefined
        ? []
        : [
            {
              resourceKind: resource.kind,
              resourceId: resource.id,
              resourceName: resource.name,
              recipient,
              level: grant.level ?? null,
              actor,
            },
          ];
    }),
  );
}

export async function removeSecretGrants(
  tx: Transaction,
  secret: { id: string; key: string },
  actor: ScopeActor | null,
): Promise<void> {
  await tx
    .select({ id: secretTable.id })
    .from(secretTable)
    .where(eq(secretTable.id, secret.id))
    .for("update");
  const grants = await tx
    .delete(secretGrantTable)
    .where(eq(secretGrantTable.secretId, secret.id))
    .returning();
  await logRemovedGrants(
    tx,
    { kind: "secret", id: secret.id, name: secret.key },
    grants,
    actor,
  );
}

export async function removeIntegrationGrants(
  tx: Transaction,
  integration: { id: string; name: string },
  actor: ScopeActor | null,
): Promise<void> {
  await tx
    .select({ id: integrationTable.id })
    .from(integrationTable)
    .where(eq(integrationTable.id, integration.id))
    .for("update");
  const grants = await tx
    .delete(integrationGrantTable)
    .where(eq(integrationGrantTable.integrationId, integration.id))
    .returning();
  await logRemovedGrants(
    tx,
    { kind: "integration", id: integration.id, name: integration.name },
    grants,
    actor,
  );
}

const HISTORY_PAGE = 25;

export async function grantHistory(
  database: Pick<Transaction, "select">,
  resourceKind: GrantResourceKind,
  resourceId: string,
  page: number,
): Promise<GrantHistoryDto> {
  const events = await database
    .select()
    .from(grantEventTable)
    .where(
      and(
        eq(grantEventTable.resourceKind, resourceKind),
        eq(grantEventTable.resourceId, resourceId),
      ),
    )
    .orderBy(desc(grantEventTable.createdAt), desc(grantEventTable.id))
    .limit(HISTORY_PAGE + 1)
    .offset(page * HISTORY_PAGE);
  return {
    events: events.slice(0, HISTORY_PAGE).map((event) => ({
      id: event.id,
      recipient: event.recipient,
      change: event.change,
      level: event.level,
      actor: event.actor,
      createdAt: event.createdAt,
    })),
    hasMore: events.length > HISTORY_PAGE,
  };
}
