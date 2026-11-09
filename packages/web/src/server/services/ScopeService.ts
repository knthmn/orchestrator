import { randomUUID } from "node:crypto";

import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import type { ScopeCreateInput, ScopeDto } from "@/definitions/scope.defn";
import { ancestorIds, effectiveDefault } from "@/lib/scopeTree";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { violatedConstraint } from "@/server/database/database";
import { scopeTable } from "@/server/database/scope.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { slugify } from "@/server/slugify";

type Deps = Pick<Cradle, "database">;

export type ScopeRow = typeof scopeTable.$inferSelect;

export type ScopeError =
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

  async root(): Promise<ScopeRow> {
    const [existing] = await this.#root();
    if (existing !== undefined) return existing;
    await this.deps.database
      .insert(scopeTable)
      .values({ id: randomUUID(), parentId: null, ...ROOT_DEFAULTS })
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

  async create(input: ScopeCreateInput): Promise<Result<ScopeRow, ScopeError>> {
    const parent = await this.get(input.parentId);
    if (parent.isErr()) return parent;
    const base = slugify(input.name, "scope");
    for (let attempt = 1; ; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${String(attempt)}`;
      try {
        const [row] = await this.deps.database
          .insert(scopeTable)
          .values({
            id: randomUUID(),
            parentId: input.parentId,
            slug,
            name: input.name,
          })
          .returning();
        if (row === undefined) throw new Error("The scope was not created");
        return ok(row);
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

  async rename(
    id: string,
    name: string,
  ): Promise<Result<ScopeRow, ScopeError>> {
    try {
      const [row] = await this.deps.database
        .update(scopeTable)
        .set({ name, updatedAt: new Date() })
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
  ): Promise<Result<ScopeRow, ScopeError>> {
    const scope = await this.get(scopeId);
    if (scope.isErr()) return scope;
    if (agentId === null) {
      if (scope.value.parentId === null)
        return err({ type: "ROOT_NEEDS_DEFAULT" });
    } else {
      const [agent] = await this.deps.database
        .select()
        .from(agentTable)
        .where(eq(agentTable.id, agentId));
      if (agent === undefined) return err({ type: "AGENT_NOT_FOUND" });
      if (agent.scopeId !== scopeId) return err({ type: "AGENT_NOT_IN_SCOPE" });
      if (agent.archivedAt !== null) return err({ type: "AGENT_ARCHIVED" });
    }
    const [row] = await this.deps.database
      .update(scopeTable)
      .set({ defaultAgentId: agentId, updatedAt: new Date() })
      .where(eq(scopeTable.id, scopeId))
      .returning();
    return row === undefined ? err({ type: "SCOPE_NOT_FOUND" }) : ok(row);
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
    defaultAgentId: row.defaultAgentId,
    createdAt: row.createdAt,
  };
}
