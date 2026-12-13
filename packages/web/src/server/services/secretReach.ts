import { createHash } from "node:crypto";

import { asc, eq, and, isNull, inArray } from "drizzle-orm";

import type {
  SecretCreatePreviewInput,
  SecretReachPreviewInput,
  SecretReachPreviewDto,
} from "@/definitions/secret.defn";
import { unsupportedGrants } from "@/lib/secretGrants";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";
import {
  secretTable,
  secretAgentTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import { triggerTable } from "@/server/database/trigger.schema";

type ScopeLink = Pick<typeof scopeTable.$inferSelect, "id" | "parentId">;

function keySubtree(
  scopes: ScopeLink[],
  root: string,
  owners: ReadonlyMap<string, string>,
) {
  const children = new Map<string, string[]>();
  const parents = new Map<string, string>();
  for (const { id, parentId } of scopes) {
    if (parentId === null) continue;
    parents.set(id, parentId);
    const siblings = children.get(parentId);
    if (siblings) siblings.push(id);
    else children.set(parentId, [id]);
  }
  let inherited: string | undefined;
  const visited = new Set<string>();
  for (
    let id = parents.get(root);
    id !== undefined && !visited.has(id);
    id = parents.get(id)
  ) {
    visited.add(id);
    inherited = owners.get(id);
    if (inherited !== undefined) break;
  }
  const nearest = new Map<string, string | undefined>();
  const pending = [{ id: root, source: inherited }];
  while (pending.length) {
    const node = pending.pop();
    if (!node || nearest.has(node.id)) continue;
    const source = owners.get(node.id) ?? node.source;
    nearest.set(node.id, source);
    for (const id of children.get(node.id) ?? []) pending.push({ id, source });
  }
  return { nearest, inherited };
}

export function descendantSecretScopes(scopes: ScopeLink[], root: string) {
  return new Set(keySubtree(scopes, root, new Map()).nearest.keys());
}

export const secretReachColumns = {
  id: secretTable.id,
  key: secretTable.key,
  scopeId: secretTable.scopeId,
  updatedAt: secretTable.updatedAt,
  includeChildScopes: secretTable.includeChildScopes,
};

export async function planSecretReach(
  tx: Transaction,
  secret: Pick<
    typeof secretTable.$inferSelect,
    keyof typeof secretReachColumns
  >,
  input: SecretReachPreviewInput,
): Promise<SecretReachPreviewDto> {
  const scopes = await tx
    .select({ id: scopeTable.id, parentId: scopeTable.parentId })
    .from(scopeTable)
    .orderBy(asc(scopeTable.id));
  const sameKey = await tx
    .select({ id: secretTable.id, scopeId: secretTable.scopeId })
    .from(secretTable)
    .where(eq(secretTable.key, secret.key))
    .orderBy(asc(secretTable.id));
  const owners = new Map(sameKey.map((row) => [row.scopeId, row.id]));
  const { nearest } = keySubtree(scopes, secret.scopeId, owners);
  const eligible = (include: boolean) =>
    new Set(include ? nearest.keys() : [secret.scopeId]);
  const before = eligible(secret.includeChildScopes);
  const after = eligible(input.includeChildScopes);
  const grant = [...new Set(input.grant)].sort();
  const revoke = new Set([...new Set(input.revoke)].sort());
  const grants = await tx
    .select()
    .from(secretAgentTable)
    .where(eq(secretAgentTable.secretId, secret.id))
    .orderBy(asc(secretAgentTable.id));
  const agents = await tx
    .select({ id: agentTable.id, scopeId: agentTable.scopeId })
    .from(agentTable)
    .where(inArray(agentTable.id, [...grant, ...grants.map((g) => g.agentId)]))
    .orderBy(asc(agentTable.id));
  const eligibleAgents = new Set(
    agents.filter((a) => after.has(a.scopeId)).map((a) => a.id),
  );
  const keepsGrant = (scopeId: string) =>
    before.has(scopeId) && after.has(scopeId);
  const continuingAgents = new Set(
    agents
      .filter((agent) => keepsGrant(agent.scopeId))
      .map((agent) => agent.id),
  );
  const kept = grants.filter(
    (g) => continuingAgents.has(g.agentId) && !revoke.has(g.agentId),
  );
  const additions = grant
    .filter((id) => eligibleAgents.has(id))
    .map((agentId) => ({
      id: agentId,
      agentId,
      grantedByAgentId: null,
      grantedByUserId: null,
      grantedByName: null,
      grantedAt: null,
      delegated: false,
    }));
  const removed = new Set(
    unsupportedGrants([...kept, ...additions]).map((g) => g.id),
  );
  const previous = new Set(grants.map((g) => g.agentId));
  const next = new Set(
    [...kept.filter((g) => !removed.has(g.id)), ...additions].map(
      (g) => g.agentId,
    ),
  );
  const triggers = await tx
    .select({
      id: triggerTable.id,
      name: triggerTable.name,
      scopeId: triggerTable.scopeId,
    })
    .from(secretTriggerTable)
    .innerJoin(triggerTable, eq(triggerTable.id, secretTriggerTable.triggerId))
    .where(
      and(
        eq(secretTriggerTable.secretId, secret.id),
        isNull(triggerTable.deletedAt),
      ),
    )
    .orderBy(asc(triggerTable.id));
  const preview = {
    eligibleScopeIds: [...after],
    gainedScopeIds: [...after].filter((id) => !before.has(id)),
    lostScopeIds: [...before].filter((id) => !after.has(id)),
    shadowedScopeIds: [...nearest]
      .filter(([, source]) => source !== secret.id)
      .map(([id]) => id),
    lostAgentIds: [...previous].filter((id) => !next.has(id)).sort(),
    gainedAgentIds: [...next].filter((id) => !previous.has(id)).sort(),
    retainedAgentIds: [...previous].filter((id) => next.has(id)).sort(),
    lostTriggers: triggers.filter((t) => !keepsGrant(t.scopeId)),
    retainedTriggers: triggers.filter((t) => keepsGrant(t.scopeId)),
  };
  const previewToken = createHash("sha256")
    .update(
      JSON.stringify([
        secret.id,
        secret.scopeId,
        secret.updatedAt,
        secret.includeChildScopes,
        input.includeChildScopes,
        grant,
        [...revoke],
        sameKey,
        agents,
        grants,
        preview,
      ]),
    )
    .digest("hex");
  return { ...preview, previewToken };
}

export async function planSecretCreation(
  tx: Transaction,
  input: SecretCreatePreviewInput,
  lock: boolean,
) {
  const { scopeId, key, includeChildScopes, agentIds } = input;
  const scopes = await tx
    .select({ id: scopeTable.id, parentId: scopeTable.parentId })
    .from(scopeTable)
    .orderBy(asc(scopeTable.id));
  const query = tx
    .select({
      id: secretTable.id,
      scopeId: secretTable.scopeId,
      includeChildScopes: secretTable.includeChildScopes,
    })
    .from(secretTable)
    .where(eq(secretTable.key, key))
    .orderBy(asc(secretTable.id));
  const records = await (lock ? query.for("share") : query);
  const owners = new Map(records.map((record) => [record.scopeId, record.id]));
  const { nearest, inherited } = keySubtree(scopes, scopeId, owners);
  const previous = records.find((record) => record.id === inherited);
  const displaced = new Set<string>();
  if (previous?.includeChildScopes) {
    const grants = await tx
      .select({ agentId: agentTable.id, scopeId: agentTable.scopeId })
      .from(secretAgentTable)
      .innerJoin(agentTable, eq(agentTable.id, secretAgentTable.agentId))
      .where(eq(secretAgentTable.secretId, previous.id));
    for (const grant of grants)
      if (nearest.get(grant.scopeId) === previous.id)
        displaced.add(grant.agentId);
  }
  const displacedAgentIds = [...displaced].sort();
  const previewToken = createHash("sha256")
    .update(
      JSON.stringify([
        scopeId,
        key,
        includeChildScopes,
        [...new Set(agentIds)].sort(),
        records,
        scopes,
        displacedAgentIds,
      ]),
    )
    .digest("hex");
  const requiresPreview =
    includeChildScopes ||
    (!owners.has(scopeId) &&
      (inherited !== undefined ||
        records.some((record) => nearest.has(record.scopeId))));
  return { preview: { previewToken, displacedAgentIds }, requiresPreview };
}
