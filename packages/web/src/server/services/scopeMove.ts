import { createHash } from "node:crypto";

import { and, eq, inArray, or, isNull, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { ScopeActor } from "@/definitions/scope.defn";
import {
  type ScopeDestination,
  type ScopeEffect,
  type ScopeMoveInput,
  ScopeMovePreview,
} from "@/definitions/scopeMove.defn";
import { ancestorIds, effectiveDefault, isWithin } from "@/lib/scopeTree";
import { unsupportedGrants } from "@/lib/secretGrants";
import { agentTable } from "@/server/database/agent.schema";
import type { Transaction } from "@/server/database/database";
import {
  integrationCommandGrantTable,
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";
import { scopeTable } from "@/server/database/scope.schema";
import {
  secretTable,
  secretAgentTable,
  secretTriggerTable,
} from "@/server/database/secret.schema";
import { skillTable } from "@/server/database/skill.schema";
import {
  triggerTable,
  triggerTargetTable,
  triggerRunTable,
} from "@/server/database/trigger.schema";
import { webhookTable } from "@/server/database/webhook.schema";

import { integrationBinding } from "./integrationBinding";
import { recordScopeEvent } from "./scopeEvents";
import type { ScopeRow } from "./ScopeService";

type Person = Extract<ScopeActor, { kind: "person" }>;
type MoveError = {
  type:
    | "INVALID_PARENT"
    | "NAME_TAKEN"
    | "MOVE_BLOCKED"
    | "STALE_MOVE"
    | "TREE_BUSY";
};

async function snapshot(tx: Transaction, input: ScopeDestination) {
  const scopes = await tx.select().from(scopeTable).orderBy(scopeTable.id);
  const agents = await tx
    .select({
      id: agentTable.id,
      name: agentTable.name,
      scopeId: agentTable.scopeId,
      manages: agentTable.managesScope,
      archived: sql<boolean>`${agentTable.archivedAt} is not null`,
    })
    .from(agentTable)
    .orderBy(agentTable.id);
  const secrets = await tx
    .select({
      id: secretTable.id,
      key: secretTable.key,
      scopeId: secretTable.scopeId,
      children: secretTable.includeChildScopes,
      updated: secretTable.updatedAt,
      set: secretTable.valueSetAt,
    })
    .from(secretTable)
    .orderBy(secretTable.id);
  const grants = await tx
    .select()
    .from(secretAgentTable)
    .orderBy(secretAgentTable.id);
  const triggerGrants = await tx
    .select()
    .from(secretTriggerTable)
    .orderBy(secretTriggerTable.secretId, secretTriggerTable.triggerId);
  const targets = await tx
    .select()
    .from(triggerTargetTable)
    .orderBy(triggerTargetTable.triggerId, triggerTargetTable.agentId);
  const triggers = await tx
    .select({
      id: triggerTable.id,
      name: triggerTable.name,
      scopeId: triggerTable.scopeId,
      signing: webhookTable.signingSecretKey,
    })
    .from(triggerTable)
    .leftJoin(webhookTable, eq(triggerTable.id, webhookTable.triggerId))
    .where(isNull(triggerTable.deletedAt))
    .orderBy(triggerTable.id);
  const connections = await tx
    .select({
      id: integrationTable.id,
      name: integrationTable.name,
      scopeId: integrationTable.scopeId,
      agentId: integrationTable.agentId,
      kind: integrationTable.kind,
      includeDescendants: integrationTable.includeDescendants,
      mode: integrationTable.authMode,
      updated: integrationTable.updatedAt,
    })
    .from(integrationTable)
    .orderBy(integrationTable.id);
  const sources = await tx
    .select()
    .from(integrationCommandGrantTable)
    .orderBy(
      integrationCommandGrantTable.integrationId,
      integrationCommandGrantTable.scopeId,
    );
  const branchIds = new Set(
    scopes
      .filter((s) => isWithin(scopes, s.id, input.scopeId))
      .map((s) => s.id),
  );
  const old = ancestorIds(scopes, input.scopeId),
    current = ancestorIds(scopes, input.parentId);
  const affectedOwners = new Set([
    ...branchIds,
    ...old.filter((id) => !current.includes(id)),
    ...current.filter((id) => !old.includes(id)),
  ]);
  const objects = await tx
    .select()
    .from(integrationObjectTable)
    .where(
      or(
        inArray(integrationObjectTable.scopeId, [...affectedOwners]),
        inArray(
          integrationObjectTable.agentId,
          agents.filter((a) => branchIds.has(a.scopeId)).map((a) => a.id),
        ),
      ),
    )
    .orderBy(
      integrationObjectTable.integrationId,
      integrationObjectTable.objectRef,
    );
  const skills = await tx
    .select({
      id: skillTable.id,
      scopeId: skillTable.scopeId,
      name: skillTable.name,
    })
    .from(skillTable)
    .orderBy(skillTable.id);
  const memory = await tx
    .select({
      scopeId: memoryEntryTable.scopeId,
      count: sql<number>`count(*)::int`,
    })
    .from(memoryEntryTable)
    .groupBy(memoryEntryTable.scopeId)
    .orderBy(memoryEntryTable.scopeId);
  const routed = new Set(
    connections
      .filter(
        (c) =>
          branchIds.has(c.scopeId) ||
          objects.some((o) => o.integrationId === c.id),
      )
      .map((c) => c.id),
  );
  const relevantAgents = agents
    .filter((a) => branchIds.has(a.scopeId))
    .map((a) => a.id);
  const pending = await tx
    .select({ id: triggerRunTable.triggerId })
    .from(triggerRunTable)
    .innerJoin(triggerTable, eq(triggerRunTable.triggerId, triggerTable.id))
    .where(
      and(
        eq(triggerRunTable.status, "pending"),
        sql`${triggerTable.integrationId} is not null`,
        or(
          inArray(triggerTable.integrationId, [...routed]),
          sql`exists (select 1 from jsonb_array_elements(${triggerRunTable.messages}) as item where ${JSON.stringify(relevantAgents)}::jsonb ? (item->>'agentId') or ${JSON.stringify([...routed])}::jsonb ? (item->>'integrationId'))`,
        ),
      ),
    )
    .orderBy(triggerRunTable.triggerId);
  return {
    scopes,
    agents,
    secrets,
    grants,
    triggerGrants,
    targets,
    triggers,
    connections,
    sources,
    objects,
    skills,
    memory,
    pending,
  };
}
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

function reviewMove(
  data: Snapshot,
  source: ScopeRow,
  destination: ScopeRow,
  person: Person,
): ScopeMovePreview {
  const { scopes, agents, secrets, grants, connections, sources, objects } =
    data;
  const next = scopes.map((s) =>
    s.id === source.id ? { ...s, parentId: destination.id } : s,
  );
  const branch = scopes.filter((s) => isWithin(scopes, s.id, source.id));
  const moved = new Set(branch.map((s) => s.id));
  const byScope = new Map(scopes.map((s) => [s.id, s]));
  const byAgent = new Map(agents.map((a) => [a.id, a]));
  const byTrigger = new Map(data.triggers.map((t) => [t.id, t]));
  const byConnection = new Map(connections.map((c) => [c.id, c]));
  const bySecret = new Map(secrets.map((s) => [s.id, s]));
  const scopeName = (id: string) => `@${byScope.get(id)?.slug ?? id}`;
  const agentName = (id: string) => byAgent.get(id)?.name ?? id;
  const receiver = (tree: ScopeRow[], id: string) => {
    const recipient = effectiveDefault(tree, id);
    return recipient ? agentName(recipient.agentId) : null;
  };
  const changes: ScopeEffect[] = [],
    blockers: ScopeEffect[] = [],
    releases: ScopeEffect[] = [];
  const block = (
    kind: ScopeEffect["kind"],
    scopeId: string,
    label: string,
    owner: string,
    agentId?: string,
    triggerId?: string,
    integrationId?: string,
  ) =>
    blockers.push({
      triggerId,
      integrationId,
      kind,
      scopeId,
      label,
      before: scopeName(owner),
      after: null,
      agentId,
    });
  const leaving = (id: string, owner: string) =>
    moved.has(id) && isWithin(scopes, id, owner) && !isWithin(next, id, owner);
  for (const t of data.targets) {
    const trigger = byTrigger.get(t.triggerId),
      agent = byAgent.get(t.agentId);
    if (trigger && agent && leaving(agent.scopeId, trigger.scopeId))
      block(
        "target",
        agent.scopeId,
        trigger.name,
        trigger.scopeId,
        agent.id,
        trigger.id,
      );
  }
  for (const g of data.triggerGrants) {
    const trigger = byTrigger.get(g.triggerId),
      secret = bySecret.get(g.secretId);
    if (trigger && secret && leaving(trigger.scopeId, secret.scopeId))
      block(
        "triggerGrant",
        trigger.scopeId,
        `${trigger.name}: ${secret.key}`,
        secret.scopeId,
        undefined,
        trigger.id,
      );
  }
  for (const [id, rows] of Map.groupBy(grants, (g) => g.secretId)) {
    const secret = bySecret.get(id);
    if (!secret) continue;
    const remaining = rows.filter((g) => {
      const a = byAgent.get(g.agentId);
      if (!a || !leaving(a.scopeId, secret.scopeId)) return true;
      block("agentGrant", a.scopeId, secret.key, secret.scopeId, g.agentId);
      return false;
    });
    if (remaining.length === rows.length) continue;
    const broken = new Set(unsupportedGrants(rows));
    for (const grant of unsupportedGrants(remaining)) {
      if (broken.has(grant)) continue;
      const a = byAgent.get(grant.agentId);
      if (a) block("delegation", a.scopeId, secret.key, secret.scopeId, a.id);
    }
  }
  for (const grant of sources) {
    const c = byConnection.get(grant.integrationId);
    if (c && leaving(grant.scopeId, c.scopeId))
      block(
        "source",
        grant.scopeId,
        c.name,
        c.scopeId,
        undefined,
        undefined,
        c.id,
      );
  }
  for (const c of connections) {
    const a = c.agentId ? byAgent.get(c.agentId) : undefined;
    if (a && leaving(a.scopeId, c.scopeId))
      block("connection", a.scopeId, c.name, c.scopeId, a.id, undefined, c.id);
  }
  for (const run of data.pending)
    block(
      "pending",
      source.id,
      byTrigger.get(run.id)?.name ?? run.id,
      source.id,
    );
  const bindings = Array.from(
    Map.groupBy(connections, (c) => c.kind),
    ([kind, rows]) => ({ kind, lookup: integrationBinding(rows) }),
  );
  const skills = Map.groupBy(data.skills, (s) => s.name),
    keys = Map.groupBy(secrets, (s) => s.key);
  const subjects = Map.groupBy(agents, (a) => a.scopeId);
  for (const { id: scopeId } of branch) {
    const old = ancestorIds(scopes, scopeId),
      current = ancestorIds(next, scopeId);
    const change = (
      kind: ScopeEffect["kind"],
      label: string,
      before: string | null,
      after: string | null,
      agentId?: string,
    ) => {
      if (before !== after)
        changes.push({ kind, scopeId, agentId, label, before, after });
    };
    change("default", "", receiver(scopes, scopeId), receiver(next, scopeId));
    for (const id of new Set([...old, ...current])) {
      if (old.includes(id) === current.includes(id)) continue;
      const inherited = (kind: ScopeEffect["kind"], label: string) => {
        change(
          kind,
          label,
          old.includes(id) ? scopeName(id) : null,
          current.includes(id) ? scopeName(id) : null,
        );
      };
      for (const manager of subjects.get(id) ?? [])
        if (manager.manages)
          inherited(
            manager.archived ? "revivedManager" : "manager",
            manager.name,
          );
      if (byScope.get(id)?.instructions) inherited("instructions", "");
      const memory = data.memory.find((m) => m.scopeId === id);
      if (memory) inherited("memory", String(memory.count));
      for (const obj of objects)
        if (obj.scopeId === id)
          inherited(
            "claim",
            `${byConnection.get(obj.integrationId)?.name ?? ""}: ${obj.objectRef}`,
          );
    }
    const residents = subjects.get(scopeId) ?? [];
    for (const [name, rows] of skills) {
      const visible = (chain: string[]) =>
        chain.find((id) => rows.some((s) => s.scopeId === id));
      const a = visible(old),
        b = visible(current);
      change("skill", name, a ? scopeName(a) : null, b ? scopeName(b) : null);
    }
    for (const [key, rows] of keys) {
      const nearest = (chain: string[]) => {
        const id = chain.find((i) => rows.some((s) => s.scopeId === i));
        const s = rows.find((r) => r.scopeId === id);
        return s && (s.scopeId === scopeId || s.children) ? s : undefined;
      };
      const a = nearest(old),
        b = nearest(current);
      for (const row of rows) {
        if (!row.children || row.id === a?.id || row.id === b?.id) continue;
        const owner = scopeName(row.scopeId);
        change(
          "eligible",
          key,
          old.includes(row.scopeId) ? owner : null,
          current.includes(row.scopeId) ? owner : null,
        );
      }
      if (a?.id === b?.id) continue;
      change(
        "secret",
        key,
        a ? scopeName(a.scopeId) : null,
        b ? scopeName(b.scopeId) : null,
      );
      for (const agent of residents) {
        const access = (s: typeof a) =>
          s && grants.some((g) => g.secretId === s.id && g.agentId === agent.id)
            ? scopeName(s.scopeId)
            : null;
        change("grant", key, access(a), access(b), agent.id);
      }
    }
    for (const { kind, lookup } of bindings) {
      const scopeDefault =
        residents.length === 0 ||
        connections.some(
          (c) =>
            c.kind === kind &&
            c.agentId &&
            residents.some((a) => a.id === c.agentId),
        );
      for (const agent of scopeDefault
        ? [undefined, ...residents]
        : residents) {
        const access = (chain: string[]) => {
          const { effective: c } = lookup(chain, agent?.id);
          if (!c) return { native: null, command: null };
          const native = `${c.name} (${scopeName(c.scopeId)})`;
          const via = sources.filter(
            (g) =>
              g.integrationId === c.id &&
              (g.scopeId === scopeId ||
                (g.includeDescendants && chain.includes(g.scopeId))),
          );
          return {
            native,
            command: via.length
              ? via.length === 1 && via[0]?.scopeId === c.scopeId
                ? native
                : `${native}: ${via.map((g) => scopeName(g.scopeId)).join(", ")}`
              : null,
          };
        };
        const a = access(old),
          b = access(current);
        change("native", kind, a.native, b.native, agent?.id);
        change("command", kind, a.command, b.command, agent?.id);
      }
    }
    for (const c of connections.filter((c) => c.scopeId === scopeId)) {
      if (!c.agentId)
        change(
          "receiver",
          c.name,
          receiver(scopes, scopeId),
          receiver(next, scopeId),
        );
      if (c.mode === "github_app")
        for (const other of connections.filter(
          (o) => o.mode === "github_app" && o.id !== c.id,
        ))
          change(
            "installation",
            c.name,
            old.includes(other.scopeId) ? other.name : null,
            current.includes(other.scopeId) ? other.name : null,
          );
    }
  }
  for (const obj of objects) {
    const agent = obj.agentId ? byAgent.get(obj.agentId) : undefined;
    const scopeId = obj.scopeId ?? agent?.scopeId;
    const c = byConnection.get(obj.integrationId);
    if (!scopeId || !moved.has(scopeId) || !c) continue;
    const label = `${c.name}: ${obj.objectRef}`;
    const delivery = (tree: ScopeRow[]) =>
      agent && !agent.archived ? agent.name : receiver(tree, scopeId);
    if (leaving(scopeId, c.scopeId))
      releases.push({
        kind: "release",
        scopeId,
        agentId: agent?.id,
        label: obj.objectRef,
        integrationId: c.id,
        connectionName: c.name,
        before: delivery(scopes),
        after: c.agentId ? agentName(c.agentId) : receiver(next, c.scopeId),
      });
    else if (delivery(scopes) !== delivery(next))
      changes.push({
        kind: "receiver",
        scopeId,
        label,
        before: delivery(scopes),
        after: delivery(next),
      });
  }
  const relevant = new Set([
    ...moved,
    ...ancestorIds(scopes, source.id),
    ...ancestorIds(next, source.id),
  ]);
  const inTree = (row: { scopeId: string }) => relevant.has(row.scopeId);
  const visibleAgents = agents.filter(inTree);
  const ids = new Set(visibleAgents.map((a) => a.id));
  const visibleConnections = connections.filter(inTree);
  const bound = new Set(visibleConnections.map((c) => c.id));
  const relevantTriggers = data.triggers.filter(inTree);
  const triggers = new Set(relevantTriggers.map((t) => t.id));
  const review = createHash("sha256")
    .update(
      JSON.stringify([
        person.id,
        source.id,
        destination.id,
        scopes.filter((s) => relevant.has(s.id)),
        visibleAgents,
        secrets.filter(inTree),
        grants.filter((g) => ids.has(g.agentId)),
        data.targets.filter(
          (t) => triggers.has(t.triggerId) || ids.has(t.agentId),
        ),
        data.triggerGrants.filter((g) => triggers.has(g.triggerId)),
        relevantTriggers,
        visibleConnections,
        sources.filter((g) => bound.has(g.integrationId) && inTree(g)),
        objects,
        data.skills.filter(inTree),
        changes,
        blockers,
        releases,
      ]),
    )
    .digest("hex");
  return ScopeMovePreview.parse({
    review,
    previousId: source.parentId ?? "",
    destination,
    scopes: branch,
    agents: agents.filter((a) => moved.has(a.scopeId)),
    changes,
    blockers,
    releases,
  });
}
export async function checkScopeMove(
  tx: Transaction,
  input: ScopeDestination,
  person: Person,
): Promise<
  Result<
    { preview: ScopeMovePreview; previous: ScopeRow; current: ScopeRow },
    MoveError
  >
> {
  const data = await snapshot(tx, input);
  const source = data.scopes.find((s) => s.id === input.scopeId),
    current = data.scopes.find((s) => s.id === input.parentId),
    previous = data.scopes.find((s) => s.id === source?.parentId);
  if (
    !source ||
    !current ||
    !previous ||
    previous.id === current.id ||
    isWithin(data.scopes, current.id, source.id)
  )
    return err({ type: "INVALID_PARENT" });
  const [conflict] = await tx
    .select({ id: scopeTable.id })
    .from(scopeTable)
    .where(
      and(
        eq(scopeTable.parentId, current.id),
        sql`lower(${scopeTable.name}) = lower(${source.name})`,
      ),
    )
    .limit(1);
  if (conflict) return err({ type: "NAME_TAKEN" });
  return ok({
    preview: reviewMove(data, source, current, person),
    previous,
    current,
  });
}

export async function commitScopeMove(
  tx: Transaction,
  input: ScopeMoveInput,
  person: Person,
): Promise<Result<ScopeMovePreview, MoveError>> {
  await tx.execute(
    sql`lock table ${scopeTable}, ${agentTable}, ${integrationTable}, ${integrationCommandGrantTable}, ${integrationObjectTable}, ${secretTable}, ${secretAgentTable}, ${secretTriggerTable}, ${triggerTable}, ${triggerTargetTable}, ${webhookTable}, ${triggerRunTable}, ${memoryEntryTable}, ${skillTable} in share row exclusive mode nowait`,
  );
  const checked = await checkScopeMove(tx, input, person);
  if (checked.isErr()) return err(checked.error);
  const { preview, previous, current } = checked.value;
  if (input.review !== preview.review) return err({ type: "STALE_MOVE" });
  if (
    preview.blockers.length ||
    (preview.releases.length && !input.releaseClaims)
  )
    return err({ type: "MOVE_BLOCKED" });
  for (const [id, claims] of Map.groupBy(
    preview.releases,
    (c) => c.integrationId,
  )) {
    if (!id) throw new Error("Missing connection");
    await tx.delete(integrationObjectTable).where(
      and(
        eq(integrationObjectTable.integrationId, id),
        inArray(
          integrationObjectTable.objectRef,
          claims.map((c) => c.label),
        ),
      ),
    );
  }
  await tx
    .update(scopeTable)
    .set({ parentId: current.id, updatedAt: new Date() })
    .where(eq(scopeTable.id, input.scopeId));
  await recordScopeEvent(tx, input.scopeId, person, {
    kind: "moved",
    previous,
    current,
    released: preview.releases.length,
  });
  return ok(preview);
}
