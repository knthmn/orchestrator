import { randomInt, randomUUID } from "node:crypto";

import { getSupportedThinkingLevels, type Models } from "@earendil-works/pi-ai";
import { and, asc, count, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import { ModelConnectionKind } from "@/definitions/modelConnection.defn";
import {
  DEFAULT_POOL_NAME,
  type ModelPoolDto,
  type ModelPoolId,
  type ModelPoolListDto,
  type ModelPoolSaveInput,
  type PoolEntry,
} from "@/definitions/modelPool.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import {
  type Drizzle,
  type Transaction,
  violatedConstraint,
} from "@/server/database/database";
import {
  modelConnectionTable,
  modelConnectionActivityTable,
  modelPoolPickTable,
  modelPoolTable,
} from "@/server/database/models.schema";
import { chooseByLottery } from "@/server/models/poolLottery";
import {
  type PoolCandidate,
  type PoolConnection,
  poolCandidates,
  type PoolPick,
  poolPairs,
  type PoolSet,
  withPools,
} from "@/server/models/pools";
import { hasAdministration } from "@/server/services/scopeAuthority";

type Deps = Pick<
  Cradle,
  "database" | "logger" | "modelProviders" | "modelQuota"
>;

export type ModelPoolRow = typeof modelPoolTable.$inferSelect;

type PoolNotFound = { type: "POOL_NOT_FOUND" };

type NotAdministrator = { type: "NOT_ADMINISTRATOR" };

export type ModelPoolSaveError =
  | NotAdministrator
  | { type: "NAME_TAKEN" }
  | { type: "MODEL_NOT_FOUND" }
  | { type: "UNSUPPORTED_THINKING_LEVEL" };

export type ModelPoolRemoveError =
  | NotAdministrator
  | PoolNotFound
  | { type: "POOL_IS_DEFAULT" }
  | { type: "POOL_IN_USE"; data: { agents: number } };

function sameSelection(left: PoolEntry, right: PoolEntry): boolean {
  if (
    left.modelId !== right.modelId ||
    left.thinkingLevel !== right.thinkingLevel
  )
    return false;
  if (left.target.kind === "connection") {
    return (
      right.target.kind === "connection" &&
      left.target.connectionId === right.target.connectionId
    );
  }
  return (
    right.target.kind === "supplier" &&
    left.target.supplier === right.target.supplier
  );
}

const ACTIVITY_WINDOW_MS = 3_600_000;

export class ModelPoolsService {
  #activityOwners = new Map<string, { owner: string }>();
  #lastActivityCleanup = 0;
  #set: PoolSet = { pools: new Map(), connections: [] };
  #loaded: Promise<void> | undefined;
  #models: Models | undefined;
  #reloading: Promise<void> = Promise.resolve();

  constructor(private deps: Deps) {
    deps.modelProviders.onReload(async () => {
      try {
        await this.reload();
      } catch (error) {
        this.#loaded = undefined;
        deps.logger.error({ err: error }, "The model pools could not reload");
      }
    });
  }

  async models(): Promise<Models> {
    const providers = await this.deps.modelProviders.models();
    await this.#load();
    this.#models ??= withPools(
      this.deps.modelQuota.wrap(providers),
      () => this.#set,
      {
        get: (sessionKey) => this.#pick(sessionKey),
        set: (sessionKey, pick) => this.#savePick(sessionKey, pick),
      },
      (candidates) => this.#choose(candidates),
      (candidate, sessionKey) => this.#recordActivity(candidate, sessionKey),
    );
    return this.#models;
  }

  bindActivityOwner(providerSessionId: string, owner: string): () => void {
    const binding = { owner };
    this.#activityOwners.set(providerSessionId, binding);
    return () => {
      if (this.#activityOwners.get(providerSessionId) === binding) {
        this.#activityOwners.delete(providerSessionId);
      }
    };
  }

  async #recordActivity(
    candidate: PoolCandidate,
    sessionKey: string,
  ): Promise<void> {
    const now = new Date();
    const binding = this.#activityOwners.get(sessionKey);
    const activityKey =
      binding === undefined
        ? `conversation:${sessionKey}`
        : `agent:${binding.owner}`;
    try {
      await this.deps.database
        .insert(modelConnectionActivityTable)
        .values({
          connectionId: candidate.connectionId,
          sessionKey: activityKey,
          lastRequestedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            modelConnectionActivityTable.connectionId,
            modelConnectionActivityTable.sessionKey,
          ],
          set: {
            lastRequestedAt: sql`greatest(${modelConnectionActivityTable.lastRequestedAt}, ${now})`,
          },
        });
      if (now.getTime() - this.#lastActivityCleanup >= 60_000) {
        this.#lastActivityCleanup = now.getTime();
        await this.deps.database
          .delete(modelConnectionActivityTable)
          .where(
            lt(
              modelConnectionActivityTable.lastRequestedAt,
              new Date(now.getTime() - ACTIVITY_WINDOW_MS),
            ),
          );
      }
    } catch (error) {
      this.deps.logger.warn(
        { err: error },
        "Recent model connection activity could not be recorded",
      );
    }
  }

  reload(): Promise<void> {
    const next = this.#reloading
      .catch(() => undefined)
      .then(() => this.#read());
    this.#reloading = next;
    return next;
  }

  async #read(): Promise<void> {
    const { database } = this.deps;
    const connections = await this.#connections();
    const known = new Set<string>(connections.map((item) => item.id));
    const rows = await database.select().from(modelPoolTable);
    for (const row of rows) {
      const kept = row.entries.filter(
        (entry) =>
          entry.target.kind !== "connection" ||
          known.has(entry.target.connectionId),
      );
      if (kept.length !== row.entries.length) {
        const updated = await database
          .update(modelPoolTable)
          .set({ entries: kept, updatedAt: new Date() })
          .where(
            and(
              eq(modelPoolTable.id, row.id),
              eq(modelPoolTable.entries, row.entries),
            ),
          )
          .returning({ id: modelPoolTable.id });
        if (updated.length === 0) return this.#read();
        row.entries = kept;
      }
    }
    this.#set = {
      connections,
      pools: new Map(
        rows.map((row) => [row.id, { name: row.name, entries: row.entries }]),
      ),
    };
  }

  async #connections(): Promise<PoolConnection[]> {
    const rows = await this.deps.database
      .select({ id: modelConnectionTable.id, kind: modelConnectionTable.kind })
      .from(modelConnectionTable)
      .orderBy(asc(modelConnectionTable.createdAt));
    return rows.flatMap((row) => {
      const kind = ModelConnectionKind.safeParse(row.kind);
      return kind.success ? [{ id: row.id, kind: kind.data }] : [];
    });
  }

  async defaultPoolId(): Promise<ModelPoolId> {
    const { database } = this.deps;
    const created = await database.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('model_pool_default'))`,
      );
      const [found] = await tx
        .select({ id: modelPoolTable.id })
        .from(modelPoolTable)
        .where(eq(modelPoolTable.isDefault, true));
      if (found !== undefined) return { id: found.id, created: false };
      const named = await tx
        .select({ name: modelPoolTable.name })
        .from(modelPoolTable);
      const taken = new Set(named.map((row) => row.name.toLowerCase()));
      let name = DEFAULT_POOL_NAME;
      for (let suffix = 2; taken.has(name.toLowerCase()); suffix++) {
        name = `${DEFAULT_POOL_NAME} ${String(suffix)}`;
      }
      const id = randomUUID();
      await tx
        .insert(modelPoolTable)
        .values({ id, name, isDefault: true, entries: [] });
      return { id, created: true };
    });
    if (created.created) await this.reload();
    return created.id;
  }

  async findByName(name: string): Promise<ModelPoolRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(modelPoolTable)
      .where(
        eq(sql`lower(${modelPoolTable.name})`, sql`lower(${name.trim()})`),
      );
    return row;
  }

  async names(): Promise<string[]> {
    const rows = await this.deps.database
      .select({ name: modelPoolTable.name })
      .from(modelPoolTable)
      .orderBy(asc(sql`lower(${modelPoolTable.name})`));
    return rows.map((row) => row.name);
  }

  async nameOf(): Promise<Map<ModelPoolId, string>> {
    const rows = await this.deps.database
      .select({ id: modelPoolTable.id, name: modelPoolTable.name })
      .from(modelPoolTable);
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  async list(): Promise<ModelPoolListDto> {
    await this.defaultPoolId();
    const models = await this.models();
    const { database } = this.deps;
    const rows = await database
      .select()
      .from(modelPoolTable)
      .orderBy(asc(sql`lower(${modelPoolTable.name})`));
    const usage = await database
      .select({ poolId: agentTable.poolId, agents: count() })
      .from(agentTable)
      .groupBy(agentTable.poolId);
    const agents = new Map(usage.map((row) => [row.poolId, row.agents]));
    const { connections } = this.#set;
    return {
      pools: rows.map((row): ModelPoolDto => ({
        id: row.id,
        name: row.name,
        isDefault: row.isDefault,
        entries: row.entries,
        available: poolPairs(models, connections, row.entries).length > 0,
        agentCount: agents.get(row.id) ?? 0,
      })),
    };
  }

  async create(
    input: ModelPoolSaveInput,
    actor?: ScopeActor,
  ): Promise<Result<ModelPoolListDto, ModelPoolSaveError>> {
    return this.deps.modelProviders.withCatalogWrite(async () => {
      const checked = await this.#check(input.entries);
      if (checked.isErr()) return err(checked.error);
      await this.defaultPoolId();
      try {
        const insert = async (tx: Transaction | Drizzle) => {
          await tx.insert(modelPoolTable).values({
            id: randomUUID(),
            name: input.name,
            isDefault: false,
            entries: input.entries,
          });
          return true;
        };
        const created =
          actor === undefined
            ? await insert(this.deps.database)
            : await this.deps.database.transaction(async (tx) =>
                (await hasAdministration(tx, actor)) ? insert(tx) : false,
              );
        if (!created) return err({ type: "NOT_ADMINISTRATOR" });
      } catch (error) {
        return this.#saveFailed(error);
      }
      await this.reload();
      return ok(await this.list());
    });
  }

  async update(
    id: ModelPoolId,
    input: ModelPoolSaveInput,
    actor?: ScopeActor,
  ): Promise<Result<ModelPoolListDto, ModelPoolSaveError | PoolNotFound>> {
    return this.deps.modelProviders.withCatalogWrite(() =>
      this.#update(id, input, actor),
    );
  }

  async #update(
    id: ModelPoolId,
    input: ModelPoolSaveInput,
    actor: ScopeActor | undefined,
  ): Promise<Result<ModelPoolListDto, ModelPoolSaveError | PoolNotFound>> {
    const [previous] = await this.deps.database
      .select({ entries: modelPoolTable.entries })
      .from(modelPoolTable)
      .where(eq(modelPoolTable.id, id));
    if (previous === undefined) return err({ type: "POOL_NOT_FOUND" });
    const checked = await this.#check(input.entries, previous.entries);
    if (checked.isErr()) return err(checked.error);
    try {
      const write = async (tx: Transaction | Drizzle) => {
        const [row] = await tx
          .update(modelPoolTable)
          .set({
            name: input.name,
            entries: input.entries,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(modelPoolTable.id, id),
              eq(modelPoolTable.entries, previous.entries),
            ),
          )
          .returning({ id: modelPoolTable.id });
        return ok(row !== undefined);
      };
      const updated =
        actor === undefined
          ? await write(this.deps.database)
          : await this.deps.database.transaction(async (tx) =>
              (await hasAdministration(tx, actor))
                ? write(tx)
                : err({ type: "NOT_ADMINISTRATOR" } as const),
            );
      if (updated.isErr()) return err(updated.error);
      if (!updated.value) return await this.#update(id, input, actor);
    } catch (error) {
      return this.#saveFailed(error);
    }
    await this.reload();
    return ok(await this.list());
  }

  async makeDefault(
    id: ModelPoolId,
    actor?: ScopeActor,
  ): Promise<Result<ModelPoolListDto, PoolNotFound | NotAdministrator>> {
    const found = await this.deps.database.transaction(async (tx) => {
      if (actor !== undefined && !(await hasAdministration(tx, actor)))
        return err({ type: "NOT_ADMINISTRATOR" } as const);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext('model_pool_default'))`,
      );
      const [row] = await tx
        .select({ id: modelPoolTable.id })
        .from(modelPoolTable)
        .where(eq(modelPoolTable.id, id))
        .for("update");
      if (row === undefined) return err({ type: "POOL_NOT_FOUND" } as const);
      await tx
        .update(modelPoolTable)
        .set({ isDefault: false, updatedAt: new Date() })
        .where(eq(modelPoolTable.isDefault, true));
      await tx
        .update(modelPoolTable)
        .set({ isDefault: true, updatedAt: new Date() })
        .where(eq(modelPoolTable.id, id));
      return ok(undefined);
    });
    if (found.isErr()) return err(found.error);
    return ok(await this.list());
  }

  async remove(
    id: ModelPoolId,
    actor?: ScopeActor,
  ): Promise<Result<ModelPoolListDto, ModelPoolRemoveError>> {
    try {
      const removed = await this.deps.database.transaction(
        async (tx): Promise<Result<void, ModelPoolRemoveError>> => {
          if (actor !== undefined && !(await hasAdministration(tx, actor)))
            return err({ type: "NOT_ADMINISTRATOR" });
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtext('model_pool_default'))`,
          );
          const [row] = await tx
            .select()
            .from(modelPoolTable)
            .where(eq(modelPoolTable.id, id))
            .for("update");
          if (row === undefined) return err({ type: "POOL_NOT_FOUND" });
          if (row.isDefault) return err({ type: "POOL_IS_DEFAULT" });
          const [usage] = await tx
            .select({ agents: count() })
            .from(agentTable)
            .where(eq(agentTable.poolId, id));
          const agents = usage?.agents ?? 0;
          if (agents > 0) return err({ type: "POOL_IN_USE", data: { agents } });
          await tx.delete(modelPoolTable).where(eq(modelPoolTable.id, id));
          return ok(undefined);
        },
      );
      if (removed.isErr()) return err(removed.error);
    } catch (error) {
      if (violatedConstraint(error, "23503") !== undefined) {
        return err({
          type: "POOL_IN_USE",
          data: { agents: await this.#agentCount(id) },
        });
      }
      throw error;
    }
    await this.reload();
    return ok(await this.list());
  }

  async #choose(candidates: readonly PoolCandidate[]): Promise<PoolCandidate> {
    const now = Date.now();
    const ids = [...new Set(candidates.map((item) => item.connectionId))];
    const [connections, counts, quotas] = await Promise.all([
      this.deps.database
        .select({
          id: modelConnectionTable.id,
          weight: modelConnectionTable.capacityWeight,
        })
        .from(modelConnectionTable)
        .where(inArray(modelConnectionTable.id, ids)),
      this.deps.database
        .select({
          id: modelConnectionActivityTable.connectionId,
          count: count(),
        })
        .from(modelConnectionActivityTable)
        .where(
          and(
            inArray(modelConnectionActivityTable.connectionId, ids),
            gt(
              modelConnectionActivityTable.lastRequestedAt,
              new Date(now - ACTIVITY_WINDOW_MS),
            ),
          ),
        )
        .groupBy(modelConnectionActivityTable.connectionId),
      Promise.all(
        ids.map(
          async (id) => [id, await this.deps.modelQuota.planQuota(id)] as const,
        ),
      ),
    ]);
    const activity = new Map(counts.map((row) => [row.id, row.count]));
    const quotaFor = new Map(quotas);
    return chooseByLottery(
      candidates,
      new Map(
        connections.map((connection) => {
          const quota = quotaFor.get(connection.id);
          return [
            connection.id,
            {
              supportedPlan: quota !== undefined,
              snapshot: quota?.snapshot,
              weight: connection.weight,
              recentRequesterCount: activity.get(connection.id) ?? 0,
            },
          ];
        }),
      ),
      () => randomInt(0x1_0000_0000) / 0x1_0000_0000,
      now,
      (connectionId, id) =>
        this.deps.modelProviders.resolvedClaudeModel(connectionId, id),
    );
  }

  async #pick(sessionKey: string): Promise<PoolPick | undefined> {
    const [row] = await this.deps.database
      .select({
        poolId: modelPoolPickTable.poolId,
        connectionId: modelPoolPickTable.connectionId,
        modelId: modelPoolPickTable.modelId,
      })
      .from(modelPoolPickTable)
      .where(eq(modelPoolPickTable.sessionKey, sessionKey));
    return row;
  }

  async #savePick(sessionKey: string, pick: PoolPick): Promise<void> {
    const values = {
      poolId: pick.poolId,
      connectionId: pick.connectionId,
      modelId: pick.modelId,
      updatedAt: new Date(),
    };
    await this.deps.database
      .insert(modelPoolPickTable)
      .values({ sessionKey, ...values })
      .onConflictDoUpdate({
        target: modelPoolPickTable.sessionKey,
        set: values,
      });
  }

  async #agentCount(id: ModelPoolId): Promise<number> {
    const [row] = await this.deps.database
      .select({ agents: count() })
      .from(agentTable)
      .where(eq(agentTable.poolId, id));
    return row?.agents ?? 0;
  }

  async #check(
    entries: readonly PoolEntry[],
    previous: readonly PoolEntry[] = [],
  ): Promise<Result<void, ModelPoolSaveError>> {
    const providers = await this.deps.modelProviders.models();
    const connections = await this.#connections();
    const remaining = [...previous];
    for (const entry of entries) {
      const index = remaining.findIndex((old) => sameSelection(old, entry));
      if (index !== -1) remaining.splice(index, 1);
      const models = poolCandidates(connections, entry).flatMap((id) => {
        const model = providers.getModel(id, entry.modelId);
        return model === undefined ? [] : [{ id, model }];
      });
      if (models.length === 0) return err({ type: "MODEL_NOT_FOUND" });
      const supported = models.filter(({ model }) =>
        getSupportedThinkingLevels(model).includes(entry.thinkingLevel),
      );
      if (supported.length === 0)
        return err({ type: "UNSUPPORTED_THINKING_LEVEL" });
      if (
        index === -1 &&
        supported.some(({ id }) =>
          this.deps.modelProviders.isRetained(id, entry.modelId),
        )
      ) {
        return err({ type: "MODEL_NOT_FOUND" });
      }
    }
    return ok(undefined);
  }

  #saveFailed(error: unknown): Result<never, ModelPoolSaveError> {
    if (violatedConstraint(error, "23505") === "model_pool_name_lower_index") {
      return err({ type: "NAME_TAKEN" });
    }
    throw error;
  }

  async #load(): Promise<void> {
    this.#loaded ??= this.reload().catch((error: unknown) => {
      this.#loaded = undefined;
      throw error;
    });
    await this.#loaded;
  }
}
