import { randomUUID } from "node:crypto";

import {
  and,
  asc,
  arrayContains,
  sql,
  eq,
  inArray,
  isNotNull,
  isNull,
  notInArray,
} from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  AgentId,
  type AgentCreateInput,
  AgentChanges,
  AgentTags,
  type AgentDto,
  type AgentTagCountDto,
} from "@/definitions/agent.defn";
import type { DeskMessageSender } from "@/definitions/desk.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  type Drizzle,
  type Transaction,
  violatedConstraint,
} from "@/server/database/database";
import {
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";

import { hasScopeAuthority, lockScopeAgents } from "./scopeAuthority";
import { recordScopeEvent } from "./scopeEvents";

type Deps = Pick<
  Cradle,
  | "agentSessions"
  | "database"
  | "newAgentWorkspace"
  | "desks"
  | "scopes"
  | "secrets"
  | "skills"
  | "triggers"
  | "attention"
  | "runner"
  | "modelPools"
>;

export type AgentRow = typeof agentTable.$inferSelect;

export type AgentError =
  | { type: "SCOPE_NOT_MANAGED" }
  | { type: "AGENT_NOT_FOUND" }
  | { type: "NAME_TAKEN" }
  | { type: "POOL_NOT_FOUND" }
  | { type: "SCOPE_NOT_FOUND" }
  | { type: "AGENT_IS_DEFAULT"; data: { scope: string } }
  | { type: "NO_DEFAULT_AGENT" }
  | { type: "HAS_AGENT_INTEGRATION"; data: { kind: string } }
  | { type: "AGENT_BUSY" };

const ADDRESS_MIN_LENGTH = 6;
const AGENT_POOL_FOREIGN_KEY = "agent_pool_id_model_pool_id_fkey";
const ADDRESS_PATTERN = /^#?([0-9a-f]{6,32})$/i;

export function addressCandidates(id: string): string[] {
  const hex = id.replaceAll("-", "").toLowerCase();
  return Array.from(
    { length: hex.length - ADDRESS_MIN_LENGTH + 1 },
    (_, index) => hex.slice(0, ADDRESS_MIN_LENGTH + index),
  );
}

const SEED_AGENT = {
  name: "Lead",
  role: "Team lead",
  kind: "lead",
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

  async listTags(): Promise<AgentTagCountDto[]> {
    return this.deps.database
      .select({ tag: sql<string>`label`, count: sql<number>`count(*)::int` })
      .from(agentTable)
      .crossJoin(sql`unnest(${agentTable.tags}) as label`)
      .groupBy(sql`label`)
      .orderBy(sql`label`);
  }

  async renameTag(
    from: string,
    to: string,
    allowMerge = false,
  ): Promise<Result<void, { type: "TAG_MERGE_REQUIRED" }>> {
    if (from === to) return ok(undefined);
    return this.deps.database.transaction(async (tx) => {
      if (!allowMerge) {
        await tx.execute(sql`lock table ${agentTable} in exclusive mode`);
        const [existing] = await tx
          .select({ id: agentTable.id })
          .from(agentTable)
          .where(arrayContains(agentTable.tags, [to]))
          .limit(1);
        if (existing !== undefined)
          return err({ type: "TAG_MERGE_REQUIRED" as const });
      }
      await tx
        .update(agentTable)
        .set({
          tags: sql`case when ${to} = any(${agentTable.tags}) then array_remove(${agentTable.tags}, ${from}) else array_replace(${agentTable.tags}, ${from}, ${to}) end`,
          updatedAt: new Date(),
        })
        .where(arrayContains(agentTable.tags, [from]));
      return ok(undefined);
    });
  }

  async deleteTag(tag: string): Promise<void> {
    await this.deps.database
      .update(agentTable)
      .set({
        tags: sql`array_remove(${agentTable.tags}, ${tag})`,
        updatedAt: new Date(),
      })
      .where(arrayContains(agentTable.tags, [tag]));
  }

  async get(id: string): Promise<Result<AgentRow, AgentError>> {
    const [row] = await this.deps.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.id, id));
    return row === undefined ? err({ type: "AGENT_NOT_FOUND" }) : ok(row);
  }

  async resolve(ref: string): Promise<Result<AgentRow, AgentError>> {
    const trimmed = ref.trim();
    if (AgentId.safeParse(trimmed.toLowerCase()).success) {
      return this.get(trimmed.toLowerCase());
    }
    const match = ADDRESS_PATTERN.exec(trimmed);
    if (match?.[1] === undefined) return err({ type: "AGENT_NOT_FOUND" });
    const [row] = await this.deps.database
      .select()
      .from(agentTable)
      .where(eq(agentTable.address, match[1].toLowerCase()));
    return row === undefined ? err({ type: "AGENT_NOT_FOUND" }) : ok(row);
  }

  async addresses(
    senders: readonly DeskMessageSender[],
  ): Promise<Map<string, string>> {
    const ids = [
      ...new Set(
        senders.flatMap((sender) =>
          sender.type === "agent" ? [sender.agentId] : [],
        ),
      ),
    ];
    if (ids.length === 0) return new Map();
    const rows = await this.deps.database
      .select({ id: agentTable.id, address: agentTable.address })
      .from(agentTable)
      .where(inArray(agentTable.id, ids));
    return new Map(rows.map((row) => [row.id, row.address]));
  }

  async seed(): Promise<void> {
    const [existing] = await this.deps.database
      .select({ id: agentTable.id })
      .from(agentTable)
      .limit(1);
    if (existing !== undefined) return;
    const root = await this.deps.scopes.root();
    const poolId = await this.deps.modelPools.defaultPoolId();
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
        address: await this.#freeAddress(tx, id),
        ...SEED_AGENT,
        poolId,
        workspace: "host",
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

  async defaultAgent(scopeId: string): Promise<Result<AgentRow, AgentError>> {
    const agentId = await this.deps.scopes.defaultAgentId(scopeId);
    if (agentId === undefined) return err({ type: "NO_DEFAULT_AGENT" });
    const agent = await this.get(agentId);
    return agent.isErr() ? err({ type: "NO_DEFAULT_AGENT" }) : agent;
  }

  async create(
    input: AgentCreateInput,
    options: {
      id?: string;
      default?: boolean;
      manages?: boolean;
      actor?: ScopeActor;
    } = {},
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
    const poolId = input.poolId ?? (await this.deps.modelPools.defaultPoolId());
    for (;;) {
      const address = await this.#freeAddress(this.deps.database, id);
      try {
        const result = await this.deps.database.transaction(async (tx) => {
          await lockScopeAgents(tx, options.actor);
          const [scope] = await tx
            .select()
            .from(scopeTable)
            .where(eq(scopeTable.id, scopeId))
            .for("no key update");
          if (scope === undefined)
            return err({ type: "SCOPE_NOT_FOUND" } as const);
          if (
            !(await hasScopeAuthority(
              tx,
              options.actor,
              scopeId,
              options.default === true || options.manages === true,
            ))
          )
            return err({ type: "SCOPE_NOT_MANAGED" } as const);
          const [row] = await tx
            .insert(agentTable)
            .values({
              id,
              address,
              name: input.name,
              role: input.role,
              ...(input.kind === undefined ? {} : { kind: input.kind }),
              tags: AgentTags.parse(input.tags ?? []),
              createdByAgentId:
                options.actor?.kind === "agent" ? options.actor.id : null,
              instructions: input.instructions,
              poolId,
              workspace: this.deps.newAgentWorkspace,
              ...(input.viewLevel === undefined
                ? {}
                : { viewLevel: input.viewLevel }),
              scopeId,
              managesScope: options.manages ?? false,
              deskSessionId: randomUUID(),
            })
            .returning();
          if (row === undefined) throw new Error("The agent was not created");
          if (options.manages === true)
            await recordScopeEvent(tx, scopeId, options.actor, {
              kind: "manages",
              agent: row,
              manages: true,
            });
          if (options.default === true) {
            const [previous] =
              scope.defaultAgentId === null
                ? []
                : await tx
                    .select()
                    .from(agentTable)
                    .where(eq(agentTable.id, scope.defaultAgentId));
            await tx
              .update(scopeTable)
              .set({ defaultAgentId: row.id, updatedAt: new Date() })
              .where(eq(scopeTable.id, scopeId));
            await recordScopeEvent(tx, scopeId, options.actor, {
              kind: "default",
              previous: previous ?? null,
              current: row,
            });
          }
          return ok(row);
        });
        if (result.isErr()) return result;
        const row = result.value;
        await this.deps.desks.applySettings(row);
        return ok(row);
      } catch (error) {
        if (violatedConstraint(error, "23503") === AGENT_POOL_FOREIGN_KEY) {
          return err({ type: "POOL_NOT_FOUND" });
        }
        const constraint = uniqueViolation(error);
        if (constraint === "agent_name_lower_index") {
          return err({ type: "NAME_TAKEN" });
        }
        if (constraint === "agent_address_key") continue;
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
    actor?: ScopeActor,
  ): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    const values = Object.fromEntries(
      Object.entries(AgentChanges.parse(changes)).filter(
        ([, value]) => value !== undefined,
      ),
    );
    try {
      const result = await this.deps.database.transaction(async (tx) => {
        await lockScopeAgents(tx, actor, id);
        const [target] = await tx
          .select()
          .from(agentTable)
          .where(eq(agentTable.id, id));
        if (target === undefined)
          return err({ type: "AGENT_NOT_FOUND" } as const);
        if (
          !(await hasScopeAuthority(
            tx,
            actor,
            target.scopeId,
            false,
            target.managesScope,
          ))
        )
          return err({ type: "SCOPE_NOT_MANAGED" } as const);
        const [row] = await tx
          .update(agentTable)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(agentTable.id, id))
          .returning();
        return row === undefined
          ? err({ type: "AGENT_NOT_FOUND" } as const)
          : ok(row);
      });
      if (result.isErr()) return result;
      const row = result.value;
      await this.deps.desks.applySettings(row);
      return ok(row);
    } catch (error) {
      if (violatedConstraint(error, "23503") === AGENT_POOL_FOREIGN_KEY) {
        return err({ type: "POOL_NOT_FOUND" });
      }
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

  async archive(
    id: string,
    actor?: ScopeActor,
  ): Promise<Result<AgentRow, AgentError>> {
    const result = await this.deps.database.transaction(async (tx) => {
      await lockScopeAgents(tx, actor, id);
      const [target] = await tx
        .select()
        .from(agentTable)
        .where(eq(agentTable.id, id));
      if (target === undefined)
        return err({ type: "AGENT_NOT_FOUND" } as const);
      if (
        !(await hasScopeAuthority(
          tx,
          actor,
          target.scopeId,
          false,
          target.managesScope,
        ))
      )
        return err({ type: "SCOPE_NOT_MANAGED" } as const);
      const [scope] = await tx
        .select()
        .from(scopeTable)
        .where(eq(scopeTable.defaultAgentId, id));
      if (scope !== undefined)
        return err({
          type: "AGENT_IS_DEFAULT",
          data: { scope: scope.name },
        } as const);
      if (target.archivedAt !== null) return ok(target);
      const [row] = await tx
        .update(agentTable)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(eq(agentTable.id, id))
        .returning();
      return row === undefined
        ? err({ type: "AGENT_NOT_FOUND" } as const)
        : ok(row);
    });
    if (result.isErr()) return result;
    await this.deps.attention.clear(result.value.id);
    await this.deps.desks.stopDesk(result.value);
    return result;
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

  async lastTurnEnds(
    rows: readonly AgentRow[],
  ): Promise<Map<string, Date | undefined>> {
    const activity = new Map(
      (
        await this.deps.agentSessions.activity(
          rows.map((row) => row.deskSessionId),
        )
      ).map((session) => [session.sessionId, session]),
    );
    return new Map(
      rows.map((row) => {
        const session = activity.get(row.deskSessionId);
        return [
          row.id,
          session?.working === true ? new Date() : session?.lastRunEndedAt,
        ];
      }),
    );
  }

  async resetMachine(
    id: string,
    options: { deleteWork: boolean },
  ): Promise<Result<AgentRow, AgentError>> {
    const agent = await this.get(id);
    if (agent.isErr()) return agent;
    const sessionId = agent.value.deskSessionId;
    const [activity] = await this.deps.agentSessions.activity([sessionId]);
    if (activity?.working === true) return err({ type: "AGENT_BUSY" });
    const subagents = await this.deps.agentSessions.subagents(sessionId);
    if (
      subagents.isOk()
        ? subagents.value.some((subagent) => subagent.status === "working")
        : subagents.error.type !== "SESSION_NOT_FOUND"
    ) {
      return err({ type: "AGENT_BUSY" });
    }
    const reset = await this.deps.runner.reset(id, options);
    return reset === "busy" ? err({ type: "AGENT_BUSY" }) : ok(agent.value);
  }

  async setManagesScope(
    id: string,
    managesScope: boolean,
    actor?: ScopeActor,
  ): Promise<Result<AgentRow, AgentError>> {
    const result = await this.deps.database.transaction(async (tx) => {
      await lockScopeAgents(tx, actor, id);
      const [previous] = await tx
        .select()
        .from(agentTable)
        .where(eq(agentTable.id, id))
        .for("update");
      if (previous === undefined)
        return err({ type: "AGENT_NOT_FOUND" } as const);
      if (!(await hasScopeAuthority(tx, actor, previous.scopeId, true)))
        return err({ type: "SCOPE_NOT_MANAGED" } as const);
      if (previous.managesScope === managesScope) return ok(previous);
      const [row] = await tx
        .update(agentTable)
        .set({ managesScope, updatedAt: new Date() })
        .where(eq(agentTable.id, id))
        .returning();
      if (row === undefined) return err({ type: "AGENT_NOT_FOUND" } as const);
      await recordScopeEvent(tx, row.scopeId, actor, {
        kind: "manages",
        agent: row,
        manages: managesScope,
      });
      return ok(row);
    });
    if (result.isErr()) return result;
    const row = result.value;
    await this.deps.desks.applySettings(row);
    return ok(row);
  }

  async #isDefault(id: string): Promise<Result<void, AgentError>> {
    const [scope] = await this.deps.scopes.defaultFor(id);
    return scope === undefined
      ? ok(undefined)
      : err({ type: "AGENT_IS_DEFAULT", data: { scope: scope.name } });
  }

  async #freeAddress(
    database: Drizzle | Transaction,
    id: string,
  ): Promise<string> {
    const candidates = addressCandidates(id);
    const taken = new Set(
      (
        await database
          .select({ address: agentTable.address })
          .from(agentTable)
          .where(inArray(agentTable.address, candidates))
      ).map((row) => row.address),
    );
    const free = candidates.find((candidate) => !taken.has(candidate));
    if (free === undefined) throw new Error("The agent has no free address");
    return free;
  }
}

export function toAgentDto(row: AgentRow): AgentDto {
  return {
    id: row.id,
    address: row.address,
    name: row.name,
    role: row.role,
    kind: row.kind,
    tags: row.tags,
    createdByAgentId: row.createdByAgentId,
    instructions: row.instructions,
    poolId: row.poolId,
    viewLevel: row.viewLevel,
    scopeId: row.scopeId,
    managesScope: row.managesScope,
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
  };
}

function uniqueViolation(error: unknown): string | undefined {
  return violatedConstraint(error, "23505");
}
