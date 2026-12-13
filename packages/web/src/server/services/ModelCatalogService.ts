import { type Models, getClientVersion } from "@earendil-works/pi-ai";
import { like, inArray, sql, or, eq, and } from "drizzle-orm";

import type {
  ModelCatalogStatus,
  ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import { MODEL_CONNECTION_KINDS } from "@/definitions/modelConnection.defn";
import type { PoolEntry } from "@/definitions/modelPool.defn";
import type { Cradle } from "@/server/cradle";
import {
  modelCatalogTable,
  modelPoolTable,
  modelPoolPickTable,
} from "@/server/database/models.schema";
import { BUILTIN_SUPPLIERS } from "@/server/models/builtinSuppliers";
import {
  catalogKey,
  catalogStatus,
  effectiveCatalog,
  retainReferences,
  type CatalogSnapshot,
  type RefreshableConnection,
  type RuntimeCatalog,
} from "@/server/models/catalogSnapshot";
import {
  fetchClaudeCatalog,
  ClaudeCatalogMissingCliError,
  ClaudeCatalogUnsupportedError,
  getBundledClaudeCatalogRoutes,
} from "@/server/models/claudeCatalog";
import type { ClaudeCodeRuntime } from "@/server/models/claudeCodeProvider";
import {
  connectionProvider,
  type ConnectionSpec,
} from "@/server/models/connectionProviders";
import {
  fetchPiCatalog,
  PiCatalogUnsupportedError,
} from "@/server/models/piCatalog";

export class ModelCatalogService {
  #snapshots = new Map<string, CatalogSnapshot>();
  #writes: Promise<void> = Promise.resolve();
  #errors = new Map<string, NonNullable<ModelCatalogStatus["error"]>>();
  #requests = new Map<string, Promise<void>>();

  constructor(private deps: Pick<Cradle, "database" | "modelCredentials">) {}

  withWrite<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#writes.then(work);
    this.#writes = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  resolvedClaudeModel(
    id: ModelConnectionId,
    modelId: string,
  ): string | undefined {
    const snapshot = this.#snapshots.get(`${getClientVersion()}:${id}`);
    return (
      snapshot?.retained[id]?.routes[modelId] ?? snapshot?.routes[modelId]
    )?.resolvedModel;
  }

  async restore() {
    const rows = await this.deps.database
      .select()
      .from(modelCatalogTable)
      .where(like(modelCatalogTable.key, `${getClientVersion()}:%`));
    this.#snapshots = new Map(rows.map((row) => [row.key, row.snapshot]));
  }

  status(spec: ConnectionSpec) {
    if (spec.kind === "endpoint") return undefined;
    const key = catalogKey(spec);
    return catalogStatus(
      spec,
      this.#snapshots.get(key),
      this.#errors.get(key) ?? null,
    );
  }

  runtime(spec: ConnectionSpec) {
    if (spec.kind === "endpoint") return undefined;
    const snapshot = this.#snapshots.get(catalogKey(spec));
    return snapshot === undefined
      ? undefined
      : effectiveCatalog(spec, snapshot);
  }

  isRetained(id: ModelConnectionId, modelId: string) {
    for (const snapshot of this.#snapshots.values()) {
      if (snapshot.retained[id]?.models.some((model) => model.id === modelId))
        return true;
    }
    return false;
  }

  refresh(
    spec: RefreshableConnection,
    models: Models,
    runtime: ClaudeCodeRuntime,
    cliStatus: () => Promise<{ found: boolean; version: string | null }>,
    connections: () => Promise<ConnectionSpec[]>,
    reload: () => Promise<void>,
  ) {
    const key = catalogKey(spec);
    const pending = this.#requests.get(key);
    if (pending !== undefined) return pending;
    const operation = this.#refresh(
      spec,
      models,
      runtime,
      cliStatus,
      connections,
      reload,
    ).finally(() => {
      this.#requests.delete(key);
    });
    this.#requests.set(key, operation);
    return operation;
  }

  async #refresh(
    spec: RefreshableConnection,
    models: Models,
    runtime: ClaudeCodeRuntime,
    cliStatus: () => Promise<{ found: boolean; version: string | null }>,
    connections: () => Promise<ConnectionSpec[]>,
    reload: () => Promise<void>,
  ) {
    const key = catalogKey(spec);
    let token: string | undefined;
    try {
      let next: CatalogSnapshot;
      const base = {
        checkedAt: new Date().toISOString(),
        etag: null,
        version: null,
        routes: {},
        incomplete: [],
        retained: {},
      };
      if (spec.kind === "anthropic") {
        const cli = await cliStatus();
        if (!cli.found) {
          this.#errors.set(key, "missingCli");
          return;
        }
        token = await models
          .getAuth(spec.id)
          .then((auth) => auth?.auth.apiKey)
          .catch(() => undefined);
        if (!token) {
          this.#errors.set(key, "signIn");
          return;
        }
        const catalog = await fetchClaudeCatalog(spec, runtime, token);
        next = {
          ...base,
          ...catalog,
          version:
            catalog.version ??
            (/^\d+\.\d+\.\d+$/.test(cli.version ?? "") ? cli.version : null),
        };
      } else {
        const previous = this.#snapshots.get(key);
        const catalog = await fetchPiCatalog(
          spec.kind,
          previous?.etag ?? undefined,
        );
        if (catalog.unchanged) {
          if (previous === undefined || !previous.etag)
            throw new Error("No cached catalog");
          next = { ...previous, retained: {} };
        } else {
          next = {
            ...base,
            models: catalog.models,
            etag: catalog.etag ?? null,
            version: catalog.version ?? null,
          };
        }
      }
      await this.withWrite(async () => {
        const all = (await connections()).filter(
          (item): item is RefreshableConnection =>
            item.kind !== "endpoint" && catalogKey(item) === key,
        );
        const previous = await this.deps.database.transaction(async (tx) => {
          if (spec.kind === "anthropic") {
            if (
              token === undefined ||
              !(await this.deps.modelCredentials.lockCurrentOAuth(
                tx,
                spec.id,
                token,
              ))
            )
              throw new Error("Sign-in changed");
          }
          const [stored] = await tx
            .select({ snapshot: modelCatalogTable.snapshot })
            .from(modelCatalogTable)
            .where(eq(modelCatalogTable.key, key));
          const previous = stored?.snapshot;
          const ids = all.map((item) => item.id);
          const supplier = MODEL_CONNECTION_KINDS[spec.kind].supplier;
          const poolRefs = await tx
            .selectDistinct({ entry: sql<PoolEntry>`ref.value` })
            .from(modelPoolTable)
            .crossJoin(
              sql`lateral jsonb_array_elements(${modelPoolTable.entries}) as ref(value)`,
            )
            .where(
              or(
                inArray(sql`ref.value #>> '{target,connectionId}'`, ids),
                eq(sql`ref.value #>> '{target,supplier}'`, supplier),
              ),
            );
          const picks = await tx
            .selectDistinct({
              id: modelPoolPickTable.connectionId,
              model: modelPoolPickTable.modelId,
            })
            .from(modelPoolPickTable)
            .where(
              inArray(
                modelPoolPickTable.connectionId,
                all.map((item) => item.id),
              ),
            );
          const supplierEntries: PoolEntry[] = [];
          const byConnection = new Map<string, PoolEntry[]>();
          for (const { entry } of poolRefs) {
            if (entry.target.kind === "supplier") supplierEntries.push(entry);
            else {
              const group = byConnection.get(entry.target.connectionId) ?? [];
              group.push(entry);
              byConnection.set(entry.target.connectionId, group);
            }
          }

          for (const item of all) {
            const old: RuntimeCatalog =
              previous === undefined
                ? {
                    models:
                      item.kind === "anthropic"
                        ? [...connectionProvider(item, runtime).getModels()]
                        : [
                            ...BUILTIN_SUPPLIERS[item.kind]
                              .factory()
                              .getModels(),
                          ],
                    routes:
                      item.kind === "anthropic"
                        ? getBundledClaudeCatalogRoutes()
                        : {},
                  }
                : effectiveCatalog(item, previous);
            retainReferences(
              item,
              old,
              next,
              [...supplierEntries, ...(byConnection.get(item.id) ?? [])],
              picks.filter((p) => p.id === item.id).map((p) => p.model),
            );
          }
          next.checkedAt = new Date().toISOString();
          await tx
            .insert(modelCatalogTable)
            .values({
              key,
              connectionId: spec.kind === "anthropic" ? spec.id : null,
              snapshot: next,
            })
            .onConflictDoUpdate({
              target: modelCatalogTable.key,
              set: { snapshot: next },
            });
          return previous;
        });
        try {
          await reload();
        } catch (error) {
          const published = and(
            eq(modelCatalogTable.key, key),
            eq(modelCatalogTable.snapshot, next),
          );
          if (previous === undefined)
            await this.deps.database.delete(modelCatalogTable).where(published);
          else
            await this.deps.database
              .update(modelCatalogTable)
              .set({ snapshot: previous })
              .where(published);
          await reload();
          throw error;
        }
        this.#errors.delete(key);
      });
    } catch (error) {
      this.#errors.set(
        key,
        error instanceof ClaudeCatalogMissingCliError
          ? "missingCli"
          : error instanceof ClaudeCatalogUnsupportedError ||
              error instanceof PiCatalogUnsupportedError
            ? "unsupported"
            : "failed",
      );
    }
  }
}
