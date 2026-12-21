import { randomUUID } from "node:crypto";

import type { Models } from "@earendil-works/pi-ai";
import { eq, isNotNull, sql } from "drizzle-orm";
import {
  createQuotaTracker,
  type QuotaAdapter,
  type QuotaObservation,
  type QuotaTarget,
  type QuotaCache,
  type QuotaSnapshot,
  type QuotaTracker,
} from "pi-quota";
import { codex } from "pi-quota/adapters";
import { withQuota } from "pi-quota/with-quota";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { ModelQuotaListDto } from "@/definitions/modelQuota.defn";
import type { Cradle } from "@/server/cradle";
import type { Transaction } from "@/server/database/database";
import {
  modelConnectionTable,
  modelQuotaTable,
} from "@/server/database/models.schema";
import { claudeCodeQuota } from "@/server/models/claudeCodeQuota";
import { quotaDto } from "@/server/models/quotaDto";
import { accountKey, recordQuota } from "@/server/models/quotaHistory";
import { API_ID } from "@/server/vendor/pi-claude-code/model-catalog";

const QUOTA_MAX_AGE_MS = 60_000;
const POLL_INTERVAL_MS = 5 * 60_000;
const IDLE_AGE_MS = 15 * 60_000;
const PULL_TIMEOUT_MS = 10_000;
const quotaGeneration = sql<
  string | null
>`${modelQuotaTable.entry}->>'generation'`;

export class ModelQuotaService {
  readonly tracker: QuotaTracker;
  readonly #cache: QuotaCache;
  #timer: NodeJS.Timeout | undefined;
  #poll: Promise<void> | undefined;
  #generations = new Map<string, string | null>();
  #reloadingAccounts = Promise.resolve();
  #wrapped: { source: Models; models: Models } | undefined;

  constructor(
    private deps: Pick<
      Cradle,
      "database" | "modelProviders" | "logger" | "metrics"
    >,
  ) {
    this.#cache = postgresQuotaCache(deps);
    const record = (target: QuotaTarget, observation: QuotaObservation) => {
      if (
        target.account !==
        accountKey(target.provider, this.#generations.get(target.provider))
      )
        return;
      recordQuota(
        this.deps.metrics,
        target.provider,
        target.account,
        observation,
      );
    };
    const adapters = [claudeCodeQuota, codex].map((adapter): QuotaAdapter => ({
      ...adapter,
      async fetch(target, signal) {
        const observation = await adapter.fetch?.(target, signal);
        if (observation) record(target, observation);
        return observation;
      },
    }));
    const tracker = createQuotaTracker({ cache: this.#cache, adapters });
    this.tracker = {
      ...tracker,
      observe(target, observation) {
        tracker.observe(target, observation);
        if (adapters.some((adapter) => adapter.matches(target)))
          record(target, observation);
      },
    };
  }

  reloadAccounts(): Promise<void> {
    const next = this.#reloadingAccounts
      .catch(() => undefined)
      .then(async () => {
        const rows = await this.deps.database
          .select({
            id: modelQuotaTable.connectionId,
            generation: quotaGeneration,
          })
          .from(modelQuotaTable)
          .where(isNotNull(quotaGeneration));
        this.#generations = new Map(
          rows.map(({ id, generation }) => [id, generation]),
        );
      });
    this.#reloadingAccounts = next;
    return next;
  }

  async resetAccount(
    tx: Transaction,
    connectionId: ModelConnectionId,
  ): Promise<void> {
    const entry = { generation: randomUUID() };
    await tx
      .insert(modelQuotaTable)
      .values({ connectionId, entry })
      .onConflictDoUpdate({
        target: modelQuotaTable.connectionId,
        set: { entry, updatedAt: new Date() },
      });
  }

  wrap(models: Models): Models {
    if (this.#wrapped?.source !== models) {
      this.#wrapped = {
        source: models,
        models: withQuota(models, this.tracker, {
          account: (model) =>
            model.api === API_ID || model.api === "openai-codex-responses"
              ? accountKey(
                  model.provider,
                  this.#generations.get(model.provider),
                )
              : undefined,
        }),
      };
    }
    return this.#wrapped.models;
  }

  async planQuota(
    id: ModelConnectionId,
  ): Promise<{ snapshot: QuotaSnapshot | undefined } | undefined> {
    const models = await this.deps.modelProviders.models();
    const model = models.getModels(id)[0];
    if (model === undefined) return undefined;
    const authType = (await models.checkAuth(id).catch(() => undefined))?.type;
    const adapter = this.tracker.adapterFor({
      provider: id,
      model,
      ...(authType === undefined ? {} : { authType }),
    });
    if (
      adapter === undefined ||
      ![claudeCodeQuota.id, codex.id].includes(adapter.id)
    )
      return undefined;
    if (adapter.id === codex.id && authType !== "oauth") {
      return { snapshot: undefined };
    }
    const [row] = await this.deps.database
      .select({ generation: quotaGeneration })
      .from(modelQuotaTable)
      .where(eq(modelQuotaTable.connectionId, id));
    const generation = row?.generation ?? null;
    const account = accountKey(id, generation);
    const snapshot =
      this.tracker.peek(account) ?? (await this.#cache.read(account))?.snapshot;
    const [latest] = await this.deps.database
      .select({ generation: quotaGeneration })
      .from(modelQuotaTable)
      .where(eq(modelQuotaTable.connectionId, id));
    if (generation !== (latest?.generation ?? null)) {
      return { snapshot: undefined };
    }
    return {
      snapshot:
        adapter.id === codex.id
          ? codexSnapshot(snapshot, Date.now())
          : snapshot,
    };
  }

  start(): void {
    if (this.#timer) return;
    const tick = () => {
      this.#poll ??= this.#refresh("background")
        .then(() => undefined)
        .catch(() => {
          this.deps.logger.warn("Background plan quota refresh failed");
        })
        .finally(() => {
          this.#poll = undefined;
        });
    };
    this.#timer = setInterval(tick, POLL_INTERVAL_MS);
    this.#timer.unref();
    tick();
  }

  async stop(): Promise<void> {
    clearInterval(this.#timer);
    this.#timer = undefined;
    await this.#poll;
  }

  list(): Promise<ModelQuotaListDto> {
    return this.#refresh("settings");
  }

  async #refresh(
    source: "background" | "settings",
  ): Promise<ModelQuotaListDto> {
    const models = await this.deps.modelProviders.models();
    const rows = await this.deps.database
      .select({
        id: modelConnectionTable.id,
        kind: modelConnectionTable.kind,
        observedAt: sql<
          string | null
        >`${modelQuotaTable.entry}->'snapshot'->>'observedAt'`,
        generation: quotaGeneration,
      })
      .from(modelConnectionTable)
      .leftJoin(
        modelQuotaTable,
        eq(modelQuotaTable.connectionId, modelConnectionTable.id),
      )
      .orderBy(modelConnectionTable.createdAt);
    const quotas = await Promise.all(
      rows.map(async ({ id, kind, generation, observedAt }) => {
        const account = accountKey(id, generation);
        if (source === "background") {
          if (kind !== "anthropic" && kind !== "openai-codex") return undefined;
          const latest = Math.max(
            Number(observedAt),
            this.tracker.peek(account)?.observedAt ?? 0,
          );
          if (Date.now() - latest < IDLE_AGE_MS) return undefined;
        }
        const model = models.getModels(id)[0];
        if (model === undefined && kind !== "anthropic") return undefined;
        const authType = (await models.checkAuth(id).catch(() => undefined))
          ?.type;
        const isCurrent = async () => {
          const [latest] = await this.deps.database
            .select({ generation: quotaGeneration })
            .from(modelConnectionTable)
            .leftJoin(
              modelQuotaTable,
              eq(modelQuotaTable.connectionId, modelConnectionTable.id),
            )
            .where(eq(modelConnectionTable.id, id));
          return latest?.generation === generation;
        };
        const target = {
          account,
          provider: id,
          connectionKind: kind,
          ...(model === undefined ? {} : { model }),
          ...(authType === undefined ? {} : { authType }),
          auth: async () => {
            const auth = await models.getAuth(id);
            return auth && (await isCurrent()) ? auth : undefined;
          },
        };
        const adapter = this.tracker.adapterFor(target);
        if (
          adapter === undefined ||
          ![claudeCodeQuota.id, codex.id].includes(adapter.id)
        )
          return undefined;
        if (adapter.id === codex.id && authType !== "oauth") {
          return quotaDto(id, undefined, Date.now());
        }
        const snapshot = await this.tracker
          .get(target, {
            maxAgeMs: QUOTA_MAX_AGE_MS,
            signal: AbortSignal.timeout(PULL_TIMEOUT_MS),
          })
          .catch(() => {
            this.deps.logger.warn(
              { connection: id },
              "The quota of a model connection could not be read",
            );
            return this.tracker.peek(account);
          });
        if (source === "background") return undefined;
        if (!(await isCurrent())) return quotaDto(id, undefined, Date.now());
        return {
          ...quotaDto(
            id,
            snapshot,
            Date.now(),
            adapter.id === codex.id ? null : 0,
          ),
          ...(generation ? { generation } : {}),
        };
      }),
    );
    return { quotas: quotas.filter((quota) => quota !== undefined) };
  }
}

function codexSnapshot(
  snapshot: QuotaSnapshot | undefined,
  now: number,
): QuotaSnapshot | undefined {
  if (snapshot === undefined) return undefined;
  return {
    ...snapshot,
    windows: snapshot.windows.map((window) => {
      const resetAt = window.resetsAt;
      if (resetAt === undefined || resetAt > now) return window;
      const { resetsAt: _resetsAt, ...reading } = window;
      if (window.observedAt >= resetAt) return reading;
      const { used: _used, status: _status, ...unknown } = reading;
      return unknown;
    }),
  };
}

function cacheKey(account: string) {
  const [id, generation] = account.split(":");
  return { connectionId: id as ModelConnectionId, generation };
}

function postgresQuotaCache(deps: Pick<Cradle, "database">): QuotaCache {
  return {
    async read(account) {
      const { connectionId, generation } = cacheKey(account);
      const [row] = await deps.database
        .select({ entry: modelQuotaTable.entry })
        .from(modelQuotaTable)
        .where(eq(modelQuotaTable.connectionId, connectionId));
      if (row?.entry.generation !== generation) return undefined;
      return row?.entry;
    },
    async write(account, { snapshot, ...fetchState }) {
      const { connectionId, generation } = cacheKey(account);
      const [connection] = await deps.database
        .select({ id: modelConnectionTable.id })
        .from(modelConnectionTable)
        .where(eq(modelConnectionTable.id, connectionId));
      if (connection === undefined) return;
      const entry: typeof modelQuotaTable.$inferInsert.entry = {
        ...fetchState,
        ...(generation === undefined ? {} : { generation }),
      };
      if (snapshot !== undefined) {
        const { raw: _raw, ...safeSnapshot } = snapshot;
        entry.snapshot = safeSnapshot;
      }
      await deps.database
        .insert(modelQuotaTable)
        .values({ connectionId, entry })
        .onConflictDoUpdate({
          target: modelQuotaTable.connectionId,
          set: {
            entry,
            updatedAt: new Date(),
          },
          setWhere: sql`coalesce(${quotaGeneration}, '') = ${generation ?? ""}`,
        });
    },
  };
}
