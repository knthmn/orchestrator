import { randomUUID } from "node:crypto";

import { and, asc, desc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { MemoryCategory } from "@/definitions/memory.defn";
import {
  nextScopeColor,
  SCOPE_OWNED_OBJECTS_LIMIT,
  type ScopeActor,
  type ScopeHistoryDto,
  type ScopeContentsDto,
  type ScopeColor,
  type ScopeCreateInput,
  type ScopeDto,
  type ScopeOwnedObjectsDto,
} from "@/definitions/scope.defn";
import type {
  ScopeDestination,
  ScopeMoveInput,
} from "@/definitions/scopeMove.defn";
import { ancestorIds, effectiveDefault } from "@/lib/scopeTree";
import { slugify } from "@/lib/slugify";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  hasPostgresErrorCode,
  violatedConstraint,
} from "@/server/database/database";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { memoryEntryTable } from "@/server/database/memory.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { scopeEventTable } from "@/server/database/scopeEvent.schema";
import { secretTable } from "@/server/database/secret.schema";
import { skillTable } from "@/server/database/skill.schema";
import { triggerTable } from "@/server/database/trigger.schema";

import { ScopeAccess } from "./scopeAccess";
import { hasScopeAuthority, lockScopeAgents } from "./scopeAuthority";
import { recordScopeEvent } from "./scopeEvents";
import { checkScopeMove, commitScopeMove } from "./scopeMove";

type Deps = Pick<Cradle, "database" | "skills" | "desks" | "logger">;

export type ScopeRow = typeof scopeTable.$inferSelect;

export type ScopeError =
  | { type: "SCOPE_NOT_MANAGED" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "ROOT_IS_PERMANENT" }
  | { type: "SCOPE_NOT_EMPTY" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "AGENT_NOT_IN_SCOPE" }
  | { type: "AGENT_ARCHIVED" }
  | { type: "ROOT_NEEDS_DEFAULT" };

const ROOT_DEFAULTS = { slug: "organization", name: "Organization" } as const;

export class ScopeService {
  constructor(private readonly deps: Deps) {}

  readonly access = new ScopeAccess();

  async previewMove(
    input: ScopeDestination,
    person: Extract<ScopeActor, { kind: "person" }>,
  ) {
    return this.deps.database.transaction(
      async (tx) =>
        (await checkScopeMove(tx, input, person)).map(
          (result) => result.preview,
        ),
      { isolationLevel: "repeatable read", accessMode: "read only" },
    );
  }

  async move(
    input: ScopeMoveInput,
    person: Extract<ScopeActor, { kind: "person" }>,
  ) {
    return this.access.move(async () => {
      let finish: ((committed: boolean) => void) | undefined;
      const result = await this.deps.database
        .transaction(async (tx) => {
          const checked = await commitScopeMove(tx, input, person);
          if (checked.isOk()) {
            const tree = await tx
              .select({ id: scopeTable.id, parentId: scopeTable.parentId })
              .from(scopeTable);
            finish = this.deps.skills.stageMove(checked.value.agents, tree);
          }
          return checked;
        })
        .catch((error: unknown) => {
          finish?.(false);
          if (
            hasPostgresErrorCode(error, "55P03") ||
            hasPostgresErrorCode(error, "40P01")
          )
            return err({ type: "TREE_BUSY" } as const);
          throw error;
        });
      if (result.isErr()) return result;
      finish?.(true);
      const affected = result.value.changes.flatMap((e) =>
        e.kind === "native" && e.agentId ? [e.agentId] : [],
      );
      if (affected.length)
        await this.deps.desks
          .refreshScopeAccess(affected)
          .catch((error: unknown) => {
            this.deps.logger.warn(
              { err: error },
              "Failed to refresh desk access after scope move",
            );
          });
      return result;
    });
  }

  async #nextColor(): Promise<ScopeColor> {
    const rows = await this.deps.database
      .select({ color: scopeTable.color })
      .from(scopeTable);
    return nextScopeColor(rows.map((row) => row.color));
  }

  async root(): Promise<ScopeRow> {
    const [existing] = await this.#root();
    if (existing !== undefined) return existing;
    await this.deps.database
      .insert(scopeTable)
      .values({
        id: randomUUID(),
        parentId: null,
        instructions: "",
        ...ROOT_DEFAULTS,
      })
      .onConflictDoNothing();
    const [root] = await this.#root();
    if (root === undefined) throw new Error("The root scope is missing");
    return root;
  }

  async list(): Promise<ScopeRow[]> {
    await this.root();
    return this.deps.database
      .select()
      .from(scopeTable)
      .orderBy(asc(scopeTable.name));
  }

  async get(id: string): Promise<Result<ScopeRow, ScopeError>> {
    const [row] = await this.deps.database
      .select()
      .from(scopeTable)
      .where(eq(scopeTable.id, id));
    return row === undefined ? err({ type: "SCOPE_NOT_FOUND" }) : ok(row);
  }

  async getBySlug(slug: string): Promise<Result<ScopeRow, ScopeError>> {
    const [row] = await this.deps.database
      .select()
      .from(scopeTable)
      .where(eq(scopeTable.slug, slug));
    return row === undefined ? err({ type: "SCOPE_NOT_FOUND" }) : ok(row);
  }

  async create(
    input: ScopeCreateInput,
    options: { id?: string; actor?: ScopeActor } = {},
  ): Promise<Result<ScopeRow, ScopeError>> {
    if (options.id !== undefined) {
      const existing = await this.get(options.id);
      if (existing.isOk()) return existing;
    }
    const parent = await this.get(input.parentId);
    if (parent.isErr()) return parent;
    const base = slugify(input.name, "scope");
    for (let attempt = 1; ; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${String(attempt)}`;
      try {
        const color = input.color ?? (await this.#nextColor());
        const row = await this.deps.database.transaction(async (tx) => {
          if (
            !(await hasScopeAuthority(tx, options.actor, input.parentId, false))
          )
            return err({ type: "SCOPE_NOT_MANAGED" } as const);
          const [created] = await tx
            .insert(scopeTable)
            .values({
              id: options.id ?? randomUUID(),
              parentId: input.parentId,
              slug,
              name: input.name,
              color,
              instructions: "",
            })
            .returning();
          if (created === undefined)
            throw new Error("The scope was not created");
          await recordScopeEvent(tx, created.id, options.actor, {
            kind: "created",
          });
          return ok(created);
        });
        return row;
      } catch (error) {
        const constraint = violatedConstraint(error, "23505");
        if (constraint === "scope_name_lower_index") {
          return err({ type: "NAME_TAKEN" });
        }
        if (constraint === "scope_slug_key") continue;
        if (violatedConstraint(error, "23503") !== undefined) {
          return err({ type: "SCOPE_NOT_FOUND" });
        }
        throw error;
      }
    }
  }

  async update(
    id: string,
    changes: { name?: string | undefined; color?: ScopeColor | undefined },
  ): Promise<Result<ScopeRow, ScopeError>> {
    const values = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    );
    try {
      const [row] = await this.deps.database
        .update(scopeTable)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(scopeTable.id, id))
        .returning();
      return row === undefined ? err({ type: "SCOPE_NOT_FOUND" }) : ok(row);
    } catch (error) {
      if (violatedConstraint(error, "23505") === "scope_name_lower_index") {
        return err({ type: "NAME_TAKEN" });
      }
      throw error;
    }
  }

  async setInstructions(
    id: string,
    instructions: string,
  ): Promise<Result<ScopeRow, ScopeError>> {
    const [row] = await this.deps.database
      .update(scopeTable)
      .set({ instructions, updatedAt: new Date() })
      .where(eq(scopeTable.id, id))
      .returning();
    return row === undefined ? err({ type: "SCOPE_NOT_FOUND" }) : ok(row);
  }

  async delete(id: string): Promise<Result<ScopeRow, ScopeError>> {
    const scope = await this.get(id);
    if (scope.isErr()) return scope;
    if (scope.value.parentId === null)
      return err({ type: "ROOT_IS_PERMANENT" });
    const parentId = scope.value.parentId;
    try {
      await this.deps.database.transaction(async (tx) => {
        await tx
          .update(triggerTable)
          .set({ scopeId: parentId })
          .where(
            and(
              eq(triggerTable.scopeId, id),
              isNotNull(triggerTable.deletedAt),
            ),
          );
        await tx.delete(scopeTable).where(eq(scopeTable.id, id));
      });
      return ok(scope.value);
    } catch (error) {
      if (
        violatedConstraint(error, "23001") !== undefined ||
        violatedConstraint(error, "23503") !== undefined
      ) {
        return err({ type: "SCOPE_NOT_EMPTY" });
      }
      throw error;
    }
  }

  async setDefaultAgent(
    scopeId: string,
    agentId: string | null,
    actor?: ScopeActor,
  ): Promise<Result<ScopeRow, ScopeError>> {
    return this.deps.database.transaction(async (tx) => {
      await lockScopeAgents(tx, actor, agentId);
      const [scope] = await tx
        .select()
        .from(scopeTable)
        .where(eq(scopeTable.id, scopeId))
        .for("no key update");
      if (scope === undefined) return err({ type: "SCOPE_NOT_FOUND" } as const);
      if (!(await hasScopeAuthority(tx, actor, scopeId, false)))
        return err({ type: "SCOPE_NOT_MANAGED" } as const);
      if (agentId === null && scope.parentId === null)
        return err({ type: "ROOT_NEEDS_DEFAULT" } as const);
      const [agent] =
        agentId === null
          ? []
          : await tx
              .select()
              .from(agentTable)
              .where(eq(agentTable.id, agentId))
              .for("update");
      if (agentId !== null) {
        if (agent === undefined)
          return err({ type: "AGENT_NOT_FOUND" } as const);
        if (agent.scopeId !== scopeId)
          return err({ type: "AGENT_NOT_IN_SCOPE" } as const);
        if (agent.archivedAt !== null)
          return err({ type: "AGENT_ARCHIVED" } as const);
      }
      if (scope.defaultAgentId === agentId) return ok(scope);
      const [previous] =
        scope.defaultAgentId === null
          ? []
          : await tx
              .select()
              .from(agentTable)
              .where(eq(agentTable.id, scope.defaultAgentId));
      const [row] = await tx
        .update(scopeTable)
        .set({ defaultAgentId: agentId, updatedAt: new Date() })
        .where(eq(scopeTable.id, scopeId))
        .returning();
      if (row === undefined) return err({ type: "SCOPE_NOT_FOUND" } as const);
      await recordScopeEvent(tx, scopeId, actor, {
        kind: "default",
        previous: previous ?? null,
        current: agent ?? null,
      });
      return ok(row);
    });
  }

  async history(scopeId: string, page: number): Promise<ScopeHistoryDto> {
    const events = await this.deps.database
      .select()
      .from(scopeEventTable)
      .where(eq(scopeEventTable.scopeId, scopeId))
      .orderBy(desc(scopeEventTable.createdAt), desc(scopeEventTable.id))
      .limit(26)
      .offset(page * 25);
    return { events: events.slice(0, 25), hasMore: events.length > 25 };
  }

  async defaultAgentId(scopeId: string): Promise<string | undefined> {
    return effectiveDefault(await this.list(), scopeId)?.agentId;
  }

  async defaultFor(agentId: string): Promise<ScopeRow[]> {
    return this.deps.database
      .select()
      .from(scopeTable)
      .where(eq(scopeTable.defaultAgentId, agentId));
  }

  async ancestorIds(scopeId: string): Promise<string[]> {
    return ancestorIds(await this.list(), scopeId);
  }

  async isWithin(scopeId: string, ancestorId: string): Promise<boolean> {
    return (await this.ancestorIds(scopeId)).includes(ancestorId);
  }

  async contents(): Promise<ScopeContentsDto[]> {
    const db = this.deps.database;
    const total = sql<number>`count(*)::int`;
    const [scopes, agents, secrets, skills, triggers, integrations, memory] =
      await Promise.all([
        this.list(),
        db
          .select({ scopeId: agentTable.scopeId, total })
          .from(agentTable)
          .groupBy(agentTable.scopeId),
        db
          .select({ scopeId: secretTable.scopeId, total })
          .from(secretTable)
          .groupBy(secretTable.scopeId),
        db
          .select({ scopeId: skillTable.scopeId, total })
          .from(skillTable)
          .groupBy(skillTable.scopeId),
        db
          .select({ scopeId: triggerTable.scopeId, total })
          .from(triggerTable)
          .where(
            and(
              isNull(triggerTable.deletedAt),
              isNull(triggerTable.integrationId),
            ),
          )
          .groupBy(triggerTable.scopeId),
        db
          .select({ scopeId: integrationTable.scopeId, total })
          .from(integrationTable)
          .where(isNull(integrationTable.agentId))
          .groupBy(integrationTable.scopeId),
        db
          .select({
            scopeId: memoryEntryTable.scopeId,
            category: memoryEntryTable.category,
            total,
          })
          .from(memoryEntryTable)
          .groupBy(memoryEntryTable.scopeId, memoryEntryTable.category),
      ]);
    const counts = (rows: { scopeId: string; total: number }[]) =>
      new Map(rows.map((row) => [row.scopeId, row.total]));
    const byScope = {
      agents: counts(agents),
      secrets: counts(secrets),
      skills: counts(skills),
      triggers: counts(triggers),
      integrations: counts(integrations),
    };
    return scopes.map((scope) => {
      const categories: Record<MemoryCategory, number> = {
        preference: 0,
        convention: 0,
        lesson: 0,
        fact: 0,
      };
      for (const row of memory) {
        if (row.scopeId === scope.id) categories[row.category] = row.total;
      }
      return {
        scopeId: scope.id,
        agents: byScope.agents.get(scope.id) ?? 0,
        secrets: byScope.secrets.get(scope.id) ?? 0,
        skills: byScope.skills.get(scope.id) ?? 0,
        triggers: byScope.triggers.get(scope.id) ?? 0,
        integrations: byScope.integrations.get(scope.id) ?? 0,
        memory: categories,
      };
    });
  }

  async ownedObjects(scopeId: string): Promise<ScopeOwnedObjectsDto> {
    const db = this.deps.database;
    const owned = db
      .select({
        integrationId: integrationObjectTable.integrationId,
        kind: sql<string>`${integrationTable.kind}`.as("kind"),
        objectRef: integrationObjectTable.objectRef,
        agentId: integrationObjectTable.agentId,
        ownedAt: integrationObjectTable.ownedAt,
        rank: sql<number>`row_number() over (partition by ${integrationObjectTable.integrationId} order by ${integrationObjectTable.ownedAt} desc)`.as(
          "rank",
        ),
        total:
          sql<number>`(count(*) over (partition by ${integrationObjectTable.integrationId}))::int`.as(
            "total",
          ),
      })
      .from(integrationObjectTable)
      .innerJoin(
        integrationTable,
        eq(integrationTable.id, integrationObjectTable.integrationId),
      )
      .innerJoin(agentTable, eq(agentTable.id, integrationObjectTable.agentId))
      .where(
        and(eq(agentTable.scopeId, scopeId), isNull(integrationTable.agentId)),
      )
      .as("owned");
    const rows = await db
      .select()
      .from(owned)
      .where(lte(owned.rank, SCOPE_OWNED_OBJECTS_LIMIT))
      .orderBy(desc(owned.ownedAt));
    const totals = new Map(rows.map((row) => [row.integrationId, row.total]));
    return {
      objects: rows.flatMap(
        ({ integrationId, kind, objectRef, agentId, ownedAt }) =>
          agentId === null
            ? []
            : [{ integrationId, kind, objectRef, agentId, ownedAt }],
      ),
      totals: [...totals].map(([integrationId, total]) => ({
        integrationId,
        total,
      })),
    };
  }

  #root() {
    return this.deps.database
      .select()
      .from(scopeTable)
      .where(isNull(scopeTable.parentId));
  }
}

export function toScopeDto(row: ScopeRow): ScopeDto {
  return {
    id: row.id,
    parentId: row.parentId,
    slug: row.slug,
    name: row.name,
    color: row.color,
    instructions: row.instructions,
    defaultAgentId: row.defaultAgentId,
    createdAt: row.createdAt,
  };
}
