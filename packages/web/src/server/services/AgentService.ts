import { randomUUID } from "node:crypto";

import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  type AgentCreateInput,
  type AgentChanges,
  type AgentDto,
  LEAD_SLUG,
} from "@/definitions/agent.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";

type Deps = Pick<Cradle, "database" | "desks">;

export type AgentRow = typeof agentTable.$inferSelect;

export type AgentError =
  | { type: "AGENT_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "LEAD_IS_PERMANENT" }
  | { type: "AGENT_ARCHIVED" };

const LEAD_DEFAULTS = {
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

const SLUG_MAX_LENGTH = 32;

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
    if (slug === LEAD_SLUG) return ok(await this.lead());
    const [row] = await this.#bySlug(slug);
    return row === undefined ? err({ type: "AGENT_NOT_FOUND" }) : ok(row);
  }

  async lead(): Promise<AgentRow> {
    const [existing] = await this.#bySlug(LEAD_SLUG);
    if (existing !== undefined) return existing;
    await this.deps.database
      .insert(agentTable)
      .values({
        id: randomUUID(),
        slug: LEAD_SLUG,
        ...LEAD_DEFAULTS,
        deskSessionId: randomUUID(),
      })
      .onConflictDoNothing({ target: agentTable.slug });
    const [lead] = await this.#bySlug(LEAD_SLUG);
    if (lead === undefined) throw new Error("The lead is missing");
    return lead;
  }

  async create(
    input: AgentCreateInput,
    options: { id?: string } = {},
  ): Promise<Result<AgentRow, AgentError>> {
    await this.lead();
    const id = options.id ?? randomUUID();
    if (options.id !== undefined) {
      const existing = await this.get(id);
      if (existing.isOk()) return ok(existing.value);
    }
    const base = slugify(input.name);
    for (let attempt = 1; ; attempt++) {
      const slug = attempt === 1 ? base : `${base}-${String(attempt)}`;
      if (slug === LEAD_SLUG) continue;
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

  async archive(id: string): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    if (agent.value.slug === LEAD_SLUG)
      return err({ type: "LEAD_IS_PERMANENT" });
    const [row] = await this.deps.database
      .update(agentTable)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(agentTable.id, id), isNull(agentTable.archivedAt)))
      .returning();
    if (row === undefined) return ok(agent.value);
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
    isLead: row.slug === LEAD_SLUG,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
  };
}

export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "agent" : slug;
}

function uniqueViolation(error: unknown): string | undefined {
  const cause = (error as { cause?: unknown }).cause ?? error;
  const { code, constraint } = cause as { code?: string; constraint?: string };
  return code === "23505" ? constraint : undefined;
}
