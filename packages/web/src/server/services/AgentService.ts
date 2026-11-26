import { randomUUID } from "node:crypto";

import { and, asc, eq, isNotNull, isNull, notInArray } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  type AgentCreateInput,
  type AgentChanges,
  type AgentDto,
} from "@/definitions/agent.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { violatedConstraint } from "@/server/database/database";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { slugify } from "@/server/slugify";

type Deps = Pick<
  Cradle,
  | "database"
  | "desks"
  | "scopes"
  | "secrets"
  | "skills"
  | "triggers"
  | "questions"
>;

export type AgentRow = typeof agentTable.$inferSelect;

export type AgentError =
  | { type: "AGENT_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "AGENT_ARCHIVED" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "AGENT_IS_DEFAULT"; data: { scope: string } }
  | { type: "NO_DEFAULT_AGENT" }
  | { type: "HAS_AGENT_INTEGRATION"; data: { kind: string } };

const SEED_AGENT = {
  slug: "lead",
  name: "Lead",
  role: "Team lead",
  tier: "medium",
  instructions: [
    "You lead a team of AI agents that work for the user.",
    "Plan the work, split it into pieces, and give each piece to the agent that fits it best.",
    "Create, update, archive and revive agents with your agent tools when the team needs it.",
    "Keep the user informed, and ask the user when a decision is theirs to make.",
  ].join("\n"),
} as const;

export class AgentService {
  constructor(private readonly deps: Deps) {}

  async listAll(): Promise<AgentRow[]> {
    const [active, archived] = await Promise.all([
      this.list({ archived: false }),
      this.list({ archived: true }),
    ]);
    return [...active, ...archived];
  }

  async list(options: { archived: boolean }): Promise<AgentRow[]> {
    return this.deps.database
      .select()
      .from(agentTable)
      .where(
        options.archived
          ? isNotNull(agentTable.archivedAt)
          : isNull(agentTable.archivedAt),
      )
      .orderBy(asc(agentTable.createdAt));
  }

  async get(id: string): Promise<Result<AgentRow, AgentError>> {
    const [row] = await this.deps.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, id));
    return row === undefined ? err({ type: "AGENT_NOT_FOUND" }) : ok(row);
  }

  async getBySlug(slug: string): Promise<Result<AgentRow, AgentError>> {
    const [row] = await this.#bySlug(slug);
    return row === undefined ? err({ type: "AGENT_NOT_FOUND" }) : ok(row);
  }

  async seed(): Promise<void> {
    const [existing] = await this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .limit(1);
    if (existing !== undefined) return;
    const root = await this.deps.scopes.root();
    await this.deps.database.transaction(async (tx) => {
      await tx
        .select({ id: scopeTable.id })
        .from(scopeTable)
        .where(eq(scopeTable.id, root.id))
        .for("update");
      const [any] = await tx
        .select({ id: agentTable.id })
        .from(agentTable)
        .limit(1);
      if (any !== undefined) return;
      const id = randomUUID();
      await tx.insert(agentTable).values({
        id,
        ...SEED_AGENT,
        managesScope: true,
        scopeId: root.id,
        deskSessionId: randomUUID(),
      });
      await tx
        .update(scopeTable)
        .set({ defaultAgentId: id, updatedAt: new Date() })
        .where(eq(scopeTable.id, root.id));
    });
  }

  async rootDefault(): Promise<Result<AgentRow, AgentError>> {
    await this.seed();
    const root = await this.deps.scopes.root();
    return this.defaultAgent(root.id);
  }

  async defaultAgent(scopeId: string): Promise<Result<AgentRow, AgentError>> {
    const agentId = await this.deps.scopes.defaultAgentId(scopeId);
    if (agentId === undefined) return err({ type: "NO_DEFAULT_AGENT" });
    const agent = await this.get(agentId);
    return agent.isErr() ? err({ type: "NO_DEFAULT_AGENT" }) : agent;
  }

  async create(
    input: AgentCreateInput,
    options: { id?: string } = {},
  ): Promise<Result<AgentRow, AgentError>> {
    await this.seed();
    const id = options.id ?? randomUUID();
    if (options.id !== undefined) {
      const existing = await this.get(id);
      if (existing.isOk()) return ok(existing.value);
    }
    const scopeId = input.scopeId ?? (await this.deps.scopes.root()).id;
    const scope = await this.deps.scopes.get(scopeId);
    if (scope.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const base = slugify(input.name, "agent");
    for (let attempt = 1; ; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${String(attempt)}`;
      try {
        const [row] = await this.deps.database
          .insert(agentTable)
          .values({
            id,
            slug,
            name: input.name,
            role: input.role,
            instructions: input.instructions,
            tier: input.tier,
            scopeId,
            deskSessionId: randomUUID(),
          })
          .returning();
        if (row === undefined) throw new Error("The agent was not created");
        await this.deps.desks.applySettings(row);
        return ok(row);
      } catch (error) {
        const constraint = uniqueViolation(error);
        if (constraint === "agent_name_lower_index") {
          return err({ type: "NAME_TAKEN" });
        }
        if (constraint === "agent_slug_key") continue;
        if (constraint === "agent_pkey" && options.id !== undefined) {
          return this.get(id);
        }
        throw error;
      }
    }
  }

  async update(
    id: string,
    changes: AgentChanges,
  ): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    if (agent.value.archivedAt !== null) return err({ type: "AGENT_ARCHIVED" });
    const values = Object.fromEntries(
      Object.entries(changes).filter(([, value]) => value !== undefined),
    );
    try {
      const [row] = await this.deps.database
        .update(agentTable)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(agentTable.id, id))
        .returning();
      if (row === undefined) return err({ type: "AGENT_NOT_FOUND" });
      await this.deps.desks.applySettings(row);
      return ok(row);
    } catch (error) {
      if (uniqueViolation(error) === "agent_name_lower_index") {
        return err({ type: "NAME_TAKEN" });
      }
      throw error;
    }
  }

  async move(
    id: string,
    scopeId: string,
  ): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    if (agent.value.scopeId === scopeId) return ok(agent.value);
    const isDefault = await this.#isDefault(id);
    if (isDefault.isErr()) return err(isDefault.error);
    const scope = await this.deps.scopes.get(scopeId);
    if (scope.isErr()) return err({ type: "SCOPE_NOT_FOUND" });
    const visible = await this.deps.scopes.ancestorIds(scopeId);
    const [stranded] = await this.deps.database
      .select({ kind: integrationTable.kind })
      .from(integrationTable)
      .where(
        and(
          eq(integrationTable.agentId, id),
          notInArray(integrationTable.scopeId, visible),
        ),
      )
      .limit(1);
    if (stranded !== undefined) {
      return err({ type: "HAS_AGENT_INTEGRATION", data: stranded });
    }
    const row = await this.deps.database.transaction(async (tx) => {
      const [updated] = await tx
        .update(agentTable)
        .set({ scopeId, updatedAt: new Date() })
        .where(eq(agentTable.id, id))
        .returning();
      if (updated === undefined) return undefined;
      await this.deps.secrets.pruneAgentGrants(tx, id, visible);
      await this.deps.triggers.pruneAgentTargets(tx, id, visible);
      await tx
        .delete(integrationObjectTable)
        .where(eq(integrationObjectTable.agentId, id));
      return updated;
    });
    if (row === undefined) return err({ type: "AGENT_NOT_FOUND" });
    await this.deps.skills.refreshAgent(id);
    await this.deps.desks.applySettings(row);
    return ok(row);
  }

  async archive(id: string): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    const isDefault = await this.#isDefault(id);
    if (isDefault.isErr()) return err(isDefault.error);
    const [row] = await this.deps.database
      .update(agentTable)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(agentTable.id, id), isNull(agentTable.archivedAt)))
      .returning();
    if (row === undefined) return ok(agent.value);
    await this.deps.questions.withdrawAll(row.id);
    await this.deps.desks.stopDesk(row);
    return ok(row);
  }

  async revive(id: string): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    const [row] = await this.deps.database
      .update(agentTable)
      .set({ archivedAt: null, updatedAt: new Date() })
      .where(eq(agentTable.id, id))
      .returning();
    return row === undefined ? err({ type: "AGENT_NOT_FOUND" }) : ok(row);
  }

  async setManagesScope(
    id: string,
    managesScope: boolean,
  ): Promise<Result<AgentRow, AgentError>> {
    const [row] = await this.deps.database
      .update(agentTable)
      .set({ managesScope, updatedAt: new Date() })
      .where(eq(agentTable.id, id))
      .returning();
    if (row === undefined) return err({ type: "AGENT_NOT_FOUND" });
    await this.deps.desks.applySettings(row);
    return ok(row);
  }

  async #isDefault(id: string): Promise<Result<void, AgentError>> {
    const [scope] = await this.deps.scopes.defaultFor(id);
    return scope === undefined
      ? ok(undefined)
      : err({ type: "AGENT_IS_DEFAULT", data: { scope: scope.name } });
  }

  #bySlug(slug: string) {
    return this.deps.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.slug, slug));
  }
}

export function toAgentDto(row: AgentRow): AgentDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    role: row.role,
    instructions: row.instructions,
    tier: row.tier,
    scopeId: row.scopeId,
    managesScope: row.managesScope,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
  };
}

function uniqueViolation(error: unknown): string | undefined {
  return violatedConstraint(error, "23505");
}
