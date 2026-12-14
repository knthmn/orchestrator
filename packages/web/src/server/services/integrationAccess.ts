import { createHash } from "node:crypto";

import { asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type {
  IntegrationAccessPreview,
  IntegrationAccessPreviewInput,
  IntegrationCommandGrant,
} from "@/definitions/integration.defn";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import {
  integrationCommandGrantTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { COMMAND_KINDS } from "@/server/integrations/kinds";
import { OAUTH_KIND } from "@/server/integrations/oauthKind";

import { integrationBinding } from "./integrationBinding";
import type { IntegrationError } from "./IntegrationService";

export async function lockIntegrationAccess(tx: Transaction) {
  await tx.execute(sql`lock table ${scopeTable}, ${agentTable} in share mode`);
  await tx.execute(
    sql`lock table ${integrationTable}, ${integrationCommandGrantTable} in share row exclusive mode`,
  );
}

export async function integrationAccessPreview(
  tx: Transaction,
  input: IntegrationAccessPreviewInput,
): Promise<Result<IntegrationAccessPreview, IntegrationError>> {
  const scopes = await tx
    .select({ id: scopeTable.id, parentId: scopeTable.parentId })
    .from(scopeTable)
    .orderBy(asc(scopeTable.id));
  const parents = new Map(scopes.map((scope) => [scope.id, scope.parentId]));
  const chains = new Map<string, string[]>();
  function lineage(scopeId: string) {
    const saved = chains.get(scopeId);
    if (saved) return saved;
    const chain: string[] = [];
    for (
      let current: string | null | undefined = scopeId;
      current && parents.has(current) && !chain.includes(current);
      current = parents.get(current)
    )
      chain.push(current);
    chains.set(scopeId, chain);
    return chain;
  }
  if (!parents.has(input.scopeId)) return err({ type: "SCOPE_NOT_FOUND" });
  const proposed = new Map(
    input.commandGrants.map((grant) => [
      grant.scopeId,
      grant.includeDescendants,
    ]),
  );
  if (
    proposed.size !== input.commandGrants.length ||
    input.commandGrants.some(
      (grant) => !lineage(grant.scopeId).includes(input.scopeId),
    ) ||
    (proposed.size > 0 && !COMMAND_KINDS.has(input.kind))
  )
    return err({
      type: "CONFIG_INVALID",
      data: { message: "Invalid command grant sources for this connection." },
    });
  const allBindings = await tx
    .select({
      id: integrationTable.id,
      name: integrationTable.name,
      authMode: integrationTable.authMode,
      scopeId: integrationTable.scopeId,
      agentId: integrationTable.agentId,
      includeDescendants: integrationTable.includeDescendants,
    })
    .from(integrationTable)
    .where(eq(integrationTable.kind, input.kind))
    .orderBy(asc(integrationTable.id));
  const bindings =
    input.kind === OAUTH_KIND
      ? allBindings.filter((row) => row.id === input.integrationId)
      : allBindings;
  const existing = bindings.find((row) => row.id === input.integrationId);
  if (input.integrationId && (!existing || existing.scopeId !== input.scopeId))
    return err({ type: "INTEGRATION_NOT_FOUND" });
  if (
    !input.integrationId &&
    bindings.some(
      (row) => row.scopeId === input.scopeId && row.agentId === null,
    )
  )
    return err({ type: "INTEGRATION_EXISTS" });
  const id = existing?.id ?? "proposed";
  const related = bindings.filter(
    (row) =>
      lineage(row.scopeId).includes(input.scopeId) ||
      lineage(input.scopeId).includes(row.scopeId),
  );
  const grantRows =
    related.length === 0
      ? []
      : await tx
          .select({
            integrationId: integrationCommandGrantTable.integrationId,
            scopeId: integrationCommandGrantTable.scopeId,
            includeDescendants: integrationCommandGrantTable.includeDescendants,
          })
          .from(integrationCommandGrantTable)
          .where(
            inArray(
              integrationCommandGrantTable.integrationId,
              related.map((row) => row.id),
            ),
          )
          .orderBy(
            asc(integrationCommandGrantTable.integrationId),
            asc(integrationCommandGrantTable.scopeId),
          );
  const grantsById = new Map<string, Map<string, boolean>>();
  for (const row of grantRows) {
    const sources =
      grantsById.get(row.integrationId) ?? new Map<string, boolean>();
    sources.set(row.scopeId, row.includeDescendants);
    grantsById.set(row.integrationId, sources);
  }
  const beforeGrants = grantRows.filter((row) => row.integrationId === id);
  if (
    input.expectedAccess &&
    (existing?.authMode !== input.expectedAccess.authMode ||
      existing.includeDescendants !== input.expectedAccess.includeDescendants ||
      beforeGrants.length !== input.expectedAccess.commandGrants.length ||
      beforeGrants.some(
        (grant) =>
          !input.expectedAccess?.commandGrants.some(
            (expected) =>
              expected.scopeId === grant.scopeId &&
              expected.includeDescendants === grant.includeDescendants,
          ),
      ))
  )
    return err({ type: "INTEGRATION_CHANGED" });
  const afterGrants = input.commandGrants
    .map(({ scopeId, includeDescendants }) => ({ scopeId, includeDescendants }))
    .toSorted((a, b) => a.scopeId.localeCompare(b.scopeId));
  const changedSources = new Set(
    [...beforeGrants, ...afterGrants]
      .map((grant) => grant.scopeId)
      .filter(
        (source) => grantsById.get(id)?.get(source) !== proposed.get(source),
      ),
  );
  const afterBinding = {
    id,
    scopeId: input.scopeId,
    agentId: existing?.agentId ?? null,
    name: existing?.name ?? input.kind,
    includeDescendants: input.includeDescendants,
  };
  function reader(
    rows: Omit<(typeof bindings)[number], "authMode">[],
    grants: IntegrationCommandGrant[],
  ) {
    const lookup = integrationBinding(rows);
    const bySource = new Map(
      grants.map((grant) => [grant.scopeId, grant.includeDescendants]),
    );
    return (scopeId: string, agentId?: string) => {
      const chain = lineage(scopeId);
      const { nearest, effective } = lookup(chain, agentId);
      const native = effective?.id === id;
      const availableSources =
        effective?.id === id
          ? bySource
          : effective && grantsById.get(effective.id);
      const allSources = availableSources
        ? chain.filter(
            (scope) =>
              availableSources.get(scope) === true ||
              (scope === scopeId && availableSources.has(scope)),
          )
        : [];
      const sources = native ? allSources : [];
      return {
        native,
        sources,
        command: sources.length > 0,
        shadowed: effective !== undefined && effective.id !== id,
        blocked: nearest !== undefined && nearest.id !== id && !effective,
        identity: effective
          ? {
              id: effective.id,
              name: effective.name,
              command: allSources.length > 0,
            }
          : null,
      };
    };
  }
  const before = reader(bindings, beforeGrants);
  const after = reader(
    [...bindings.filter((row) => row.id !== id), afterBinding],
    afterGrants,
  );
  const preview: IntegrationAccessPreview = {
    revision: "",
    gainedScopeIds: [],
    lostScopeIds: [],
    commandGainedScopeIds: [],
    commandLostScopeIds: [],
    commandRetainedScopeIds: [],
    shadowedScopeIds: [],
    blockedScopeIds: [],
    displacedAccess: [],
    agents: [],
  };
  function displacement(
    scopeId: string,
    agent: { id: string; name: string } | undefined,
    was: ReturnType<typeof before>,
    next: ReturnType<typeof after>,
  ) {
    if (
      was.identity &&
      was.identity.id !== id &&
      was.identity.id !== next.identity?.id
    )
      preview.displacedAccess.push({
        scopeId,
        agentId: agent?.id ?? null,
        agentName: agent?.name ?? null,
        previous: was.identity,
        replacement: next.identity
          ? { name: next.identity.name, command: next.identity.command }
          : null,
      });
  }
  for (const scope of scopes) {
    if (!lineage(scope.id).includes(input.scopeId) || existing?.agentId)
      continue;
    const was = before(scope.id),
      next = after(scope.id);
    if (!was.native && next.native) preview.gainedScopeIds.push(scope.id);
    if (was.native && !next.native) preview.lostScopeIds.push(scope.id);
    if (!was.command && next.command)
      preview.commandGainedScopeIds.push(scope.id);
    if (was.command && !next.command)
      preview.commandLostScopeIds.push(scope.id);
    if (
      was.command &&
      next.command &&
      [...was.sources, ...next.sources].some((source) =>
        changedSources.has(source),
      )
    )
      preview.commandRetainedScopeIds.push(scope.id);
    displacement(scope.id, undefined, was, next);
    if (next.blocked) preview.blockedScopeIds.push(scope.id);
    if (next.shadowed) preview.shadowedScopeIds.push(scope.id);
  }
  const agents = await tx
    .select({
      id: agentTable.id,
      name: agentTable.name,
      scopeId: agentTable.scopeId,
    })
    .from(agentTable)
    .where(isNull(agentTable.archivedAt))
    .orderBy(asc(agentTable.id));
  for (const agent of agents) {
    if (
      !lineage(agent.scopeId).includes(input.scopeId) ||
      (existing?.agentId && agent.id !== existing.agentId)
    )
      continue;
    const was = before(agent.scopeId, agent.id),
      next = after(agent.scopeId, agent.id);
    displacement(agent.scopeId, agent, was, next);
    preview.agents.push({
      ...agent,
      nativeBefore: was.native,
      nativeAfter: next.native,
      commandBefore: was.command,
      commandAfter: next.command,
    });
  }
  preview.revision = createHash("sha256")
    .update(
      JSON.stringify([
        input.kind,
        existing,
        afterBinding,
        beforeGrants,
        afterGrants,
        scopes.filter((scope) => lineage(scope.id).includes(input.scopeId)),
        related,
        grantRows,
        preview,
      ]),
    )
    .digest("hex");
  return ok(preview);
}
