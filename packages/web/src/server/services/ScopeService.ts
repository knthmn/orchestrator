import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  count,
  desc,
  eq,
  isNotNull,
  isNull,
  lte,
  sql,
} from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import { err, ok, type Result } from "neverthrow";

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
import { slugify } from "@/lib/slugify";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { violatedConstraint } from "@/server/database/database";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { scopeEventTable } from "@/server/database/scopeEvent.schema";
import { secretGrantTable } from "@/server/database/secret.schema";
import {
  skillEnablementTable,
  skillTable,
} from "@/server/database/skill.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { logRemovedScopeGrants } from "@/server/services/grants";

import { hasAdministration } from "./scopeAuthority";
import { recordScopeEvent } from "./scopeEvents";

type Deps = Pick<Cradle, "database">;

export type ScopeRow = typeof scopeTable.$inferSelect;

export type ScopeError =
  | { type: "NOT_ADMINISTRATOR" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "LAST_SCOPE" }
  | { type: "SCOPE_NOT_EMPTY" };

const FIRST_SCOPE = { slug: "general", name: "General" } as const;

export class ScopeService {
  constructor(private readonly deps: Deps) {}

  async #nextColor(): Promise<ScopeColor> {
    const rows = await this.deps.database
      .select({ color: scopeTable.color })
      .from(scopeTable);
    return nextScopeColor(rows.map((row) => row.color));
  }

  async first(): Promise<ScopeRow> {
    const [existing] = await this.#first();
    if (existing !== undefined) return existing;
    await this.deps.database.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('scope_seed'))`,
      );
      const [any] = await tx
        .select({ id: scopeTable.id })
        .from(scopeTable)
        .limit(1);
      if (any !== undefined) return;
      await tx
        .insert(scopeTable)
        .values({ id: randomUUID(), instructions: "", ...FIRST_SCOPE })
        .onConflictDoNothing();
    });
    const [first] = await this.#first();
    if (first === undefined) throw new Error("The first scope is missing");
    return first;
  }

  async list(): Promise<ScopeRow[]> {
    await this.first();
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
    actor: ScopeActor,
    options: { id?: string } = {},
  ): Promise<Result<ScopeRow, ScopeError>> {
    if (options.id !== undefined) {
      const existing = await this.get(options.id);
      if (existing.isOk()) return existing;
    }
    const base = slugify(input.name, "scope");
    for (let attempt = 1; ; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${String(attempt)}`;
      try {
        const color = input.color ?? (await this.#nextColor());
        const row = await this.deps.database.transaction(async (tx) => {
          if (!(await hasAdministration(tx, actor))) return undefined;
          const [created] = await tx
            .insert(scopeTable)
            .values({
              id: options.id ?? randomUUID(),
              slug,
              name: input.name,
              color,
              instructions: "",
            })
            .returning();
          if (created === undefined)
            throw new Error("The scope was not created");
          await recordScopeEvent(tx, created.id, actor, { kind: "created" });
          return created;
        });
        return row === undefined ? err({ type: "NOT_ADMINISTRATOR" }) : ok(row);
      } catch (error) {
        const constraint = violatedConstraint(error, "23505");
        if (constraint === "scope_name_lower_index") {
          return err({ type: "NAME_TAKEN" });
        }
        if (constraint === "scope_slug_key") continue;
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
    actor: ScopeActor,
  ): Promise<Result<ScopeRow, ScopeError>> {
    return this.#setText(id, "instructions", instructions, actor);
  }

  async setTrustPolicy(
    id: string,
    trustPolicy: string,
    actor: ScopeActor,
  ): Promise<Result<ScopeRow, ScopeError>> {
    return this.#setText(id, "trustPolicy", trustPolicy, actor);
  }

  async #setText(
    id: string,
    field: "instructions" | "trustPolicy",
    text: string,
    actor: ScopeActor,
  ): Promise<Result<ScopeRow, ScopeError>> {
    return this.deps.database.transaction(async (tx) => {
      if (!(await hasAdministration(tx, actor)))
        return err({ type: "NOT_ADMINISTRATOR" } as const);
      const [scope] = await tx
        .select()
        .from(scopeTable)
        .where(eq(scopeTable.id, id))
        .for("no key update");
      if (scope === undefined) return err({ type: "SCOPE_NOT_FOUND" } as const);
      if (scope[field] === text) return ok(scope);
      const [row] = await tx
        .update(scopeTable)
        .set({ [field]: text, updatedAt: new Date() })
        .where(eq(scopeTable.id, id))
        .returning();
      if (row === undefined) return err({ type: "SCOPE_NOT_FOUND" } as const);
      await recordScopeEvent(tx, id, actor, {
        kind: field === "instructions" ? "instructions" : "trust_policy",
        previous: scope[field],
        current: text,
      });
      return ok(row);
    });
  }

  async delete(
    id: string,
    actor: ScopeActor | null = null,
  ): Promise<Result<ScopeRow, ScopeError>> {
    const scope = await this.get(id);
    if (scope.isErr()) return scope;
    try {
      return await this.deps.database.transaction(async (tx) => {
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtext('scope_seed'))`,
        );
        const [total] = await tx.select({ total: count() }).from(scopeTable);
        if ((total?.total ?? 0) <= 1)
          return err({ type: "LAST_SCOPE" } as const);
        await tx
          .delete(triggerTable)
          .where(
            and(
              eq(triggerTable.scopeId, id),
              isNotNull(triggerTable.deletedAt),
            ),
          );
        await logRemovedScopeGrants(tx, scope.value, actor);
        await tx.delete(scopeTable).where(eq(scopeTable.id, id));
        return ok(scope.value);
      });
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

  async contents(): Promise<ScopeContentsDto[]> {
    const db = this.deps.database;
    const total = sql<number>`count(*)::int`;
    const usable = unionAll(
      db.select({ scopeId: skillTable.scopeId }).from(skillTable),
      db
        .select({ scopeId: skillEnablementTable.scopeId })
        .from(skillEnablementTable)
        .innerJoin(skillTable, eq(skillTable.id, skillEnablementTable.skillId))
        .where(isNotNull(skillTable.publishedAt)),
    ).as("usable_skill");
    const [scopes, agents, secrets, skills, triggers, integrations] =
      await Promise.all([
        this.list(),
        db
          .select({ scopeId: agentTable.scopeId, total })
          .from(agentTable)
          .groupBy(agentTable.scopeId),
        db
          .select({ scopeId: secretGrantTable.scopeId, total })
          .from(secretGrantTable)
          .where(isNotNull(secretGrantTable.scopeId))
          .groupBy(secretGrantTable.scopeId),
        db
          .select({ scopeId: usable.scopeId, total })
          .from(usable)
          .groupBy(usable.scopeId),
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
      ]);
    const counts = (rows: { scopeId: string | null; total: number }[]) =>
      new Map(rows.map((row) => [row.scopeId ?? "", row.total]));
    const byScope = {
      agents: counts(agents),
      secrets: counts(secrets),
      skills: counts(skills),
      triggers: counts(triggers),
      integrations: counts(integrations),
    };
    return scopes.map((scope) => {
      return {
        scopeId: scope.id,
        agents: byScope.agents.get(scope.id) ?? 0,
        secrets: byScope.secrets.get(scope.id) ?? 0,
        skills: byScope.skills.get(scope.id) ?? 0,
        triggers: byScope.triggers.get(scope.id) ?? 0,
        integrations: byScope.integrations.get(scope.id) ?? 0,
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

  #first() {
    return this.deps.database
      .select()
      .from(scopeTable)
      .orderBy(asc(scopeTable.createdAt), asc(scopeTable.id))
      .limit(1);
  }
}

export function toScopeDto(row: ScopeRow): ScopeDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    color: row.color,
    instructions: row.instructions,
    trustPolicy: row.trustPolicy,
    createdAt: row.createdAt,
  };
}
