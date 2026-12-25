import { rm } from "node:fs/promises";
import { join } from "node:path";

import {
  type Api,
  createModels,
  getSupportedThinkingLevels,
  type Credential,
  InMemoryCredentialStore,
  type Model,
  type Models,
  type MutableModels,
} from "@earendil-works/pi-ai";
import { eq, sql } from "drizzle-orm";
import { err, ok, type Result } from "neverthrow";

import {
  type ClaudeCodeStatusDto,
  CONNECTIONS_PER_KIND_MAX,
  type EndpointModelListDto,
  type EndpointModelListInput,
  type EndpointSaveInput,
  type EndpointTestInput,
  MODEL_CONNECTION_KINDS,
  type ModelConnectionAuthMethod,
  type ModelConnectionDto,
  type ModelConnectionListDto,
  ModelConnectionId,
  ModelConnectionKind,
  type ModelConnectionRenameInput,
  type ModelConnectionStatus,
  type ModelConnectionTestDto,
  type ProviderKeySaveInput,
} from "@/definitions/modelConnection.defn";
import type { ScopeActor } from "@/definitions/scope.defn";
import type { Cradle } from "@/server/cradle";
import {
  hasPostgresErrorCode,
  type Transaction,
} from "@/server/database/database";
import { modelConnectionTable } from "@/server/database/models.schema";
import { pickTestModel, testModelIds } from "@/server/models/builtinSuppliers";
import type { RuntimeCatalog } from "@/server/models/catalogSnapshot";
import {
  type ClaudeCodeRuntime,
  claudeConfigDir,
} from "@/server/models/claudeCodeProvider";
import { claudeCodeStatus } from "@/server/models/claudeCodeStatus";
import {
  type ConnectionSpec,
  connectionProvider,
  newConnectionId,
  storedCredentialsOnly,
} from "@/server/models/connectionProviders";
import { runConnectionTest } from "@/server/models/connectionTest";
import { fetchEndpointModelIds } from "@/server/models/endpointModelList";
import { redact } from "@/server/models/errorText";
import { isSameOrigin } from "@/server/models/sameOrigin";
import type { ModelCatalogService } from "@/server/services/ModelCatalogService";
import { hasAdministration } from "@/server/services/scopeAuthority";

export type ConnectionNotFound = { type: "CONNECTION_NOT_FOUND" };
export type ConnectionWriteError =
  | ConnectionNotFound
  | { type: "DUPLICATE_NAME" }
  | { type: "TOO_MANY_CONNECTIONS" }
  | { type: "KEY_TEST_FAILED" }
  | { type: "NOT_ADMINISTRATOR" };

const DRAFT_ID: ModelConnectionId = "conn-draft0000000";
const CLAUDE_STATUS_TTL_MS = 60_000;

type ConnectionRow = typeof modelConnectionTable.$inferSelect;

export class ModelProvidersService {
  readonly #models: MutableModels;
  readonly #catalogs: ModelCatalogService;
  #reloading: Promise<void> = Promise.resolve();
  #loaded: Promise<void> | undefined;
  #claudeStatus:
    | { expires: number; status: Promise<ClaudeCodeStatusDto> }
    | undefined;
  readonly #reloadListeners: (() => Promise<void>)[] = [];

  constructor(private deps: Cradle) {
    this.#catalogs = deps.modelCatalog;
    this.#models = createModels({
      credentials: deps.modelCredentials,
      authContext: storedCredentialsOnly,
    });
  }

  async models(): Promise<Models> {
    this.#loaded ??= this.reload().catch((error: unknown) => {
      this.#loaded = undefined;
      throw error;
    });
    await this.#loaded;
    return this.#models;
  }

  reload(): Promise<void> {
    const next = this.#reloading
      .catch(() => undefined)
      .then(() => this.#reload());
    this.#reloading = next;
    return next;
  }

  async #reload(): Promise<void> {
    const rows = await this.deps.database.select().from(modelConnectionTable);
    await this.deps.modelQuota.reloadAccounts();
    await this.#catalogs.restore();
    syncProviders(this.#models, this.#specs(rows), this.#runtime(), (spec) =>
      this.#catalogs.runtime(spec),
    );
    for (const listener of this.#reloadListeners) await listener();
  }

  #specs(rows: readonly ConnectionRow[]): ConnectionSpec[] {
    const specs: ConnectionSpec[] = [];
    for (const row of rows) {
      const spec = toSpec(row);
      if (spec === undefined) {
        this.deps.logger.warn(
          { connection: row.id, kind: row.kind },
          "A model connection has an unknown kind and is not loaded",
        );
      } else {
        specs.push(spec);
      }
    }
    return specs;
  }

  withCatalogWrite<T>(work: () => Promise<T>): Promise<T> {
    return this.#catalogs.withWrite(work);
  }

  resolvedClaudeModel(
    id: ModelConnectionId,
    modelId: string,
  ): string | undefined {
    return this.#catalogs.resolvedClaudeModel(id, modelId);
  }

  isRetained(id: ModelConnectionId, modelId: string) {
    return this.#catalogs.isRetained(id, modelId);
  }

  async refreshCatalog(
    id: ModelConnectionId,
  ): Promise<
    Result<
      ModelConnectionListDto,
      ConnectionNotFound | { type: "CATALOG_REFRESH_UNSUPPORTED" }
    >
  > {
    const row = await this.#row(id);
    const spec = row === undefined ? undefined : toSpec(row);
    if (spec === undefined) return err({ type: "CONNECTION_NOT_FOUND" });
    if (spec.kind === "endpoint")
      return err({ type: "CATALOG_REFRESH_UNSUPPORTED" });
    await this.#catalogs.refresh(
      spec,
      await this.models(),
      this.#runtime(),
      () => this.#claudeCodeStatus(),
      async () =>
        this.#specs(
          await this.deps.database.select().from(modelConnectionTable),
        ),
      () => this.reload(),
    );
    return ok(await this.list());
  }

  onReload(listener: () => Promise<void>) {
    this.#reloadListeners.push(listener);
  }

  async #claudeCodeStatus(): Promise<ClaudeCodeStatusDto> {
    const now = Date.now();
    if (this.#claudeStatus === undefined || this.#claudeStatus.expires < now) {
      this.#claudeStatus = {
        expires: now + CLAUDE_STATUS_TTL_MS,
        status: claudeCodeStatus(this.deps.claudeCommand),
      };
    }
    return this.#claudeStatus.status;
  }

  #runtime(): ClaudeCodeRuntime {
    return {
      command: this.deps.claudeCommand,
      configRoot: join(this.deps.dataDir, "claude"),
    };
  }

  async list(): Promise<ModelConnectionListDto> {
    const models = await this.models();
    const rows = await this.deps.database
      .select()
      .from(modelConnectionTable)
      .orderBy(modelConnectionTable.createdAt);
    const stored = new Map(
      (await this.deps.modelCredentials.list()).map((info) => [
        info.providerId,
        info.type,
      ]),
    );
    const unreadable = await this.deps.modelCredentials.unreadable();
    const connections: ModelConnectionDto[] = [];
    for (const row of rows) {
      const spec = toSpec(row);
      if (spec === undefined) continue;
      const type = stored.get(row.id);
      const isUnreadable = unreadable.has(row.id);
      connections.push({
        id: row.id,
        kind: spec.kind,
        name: row.name,
        capacityWeight: row.capacityWeight,
        status: status(spec.kind, type, isUnreadable),
        catalog: this.#catalogs.status(spec),
        credential: authMethod(type),
        endpoint:
          spec.kind === "endpoint" &&
          row.baseUrl !== null &&
          row.models !== null
            ? { baseUrl: row.baseUrl, models: row.models }
            : null,
        models: (await this.#catalog(models, row.id))
          .map((model) => ({
            id: model.id,
            name: model.name,
            thinkingLevels: getSupportedThinkingLevels(model),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      });
    }
    return {
      connections,
      claudeCode: await this.#claudeCodeStatus(),
    };
  }

  async saveEndpoint(
    input: EndpointSaveInput,
    actor?: ScopeActor,
  ): Promise<Result<ModelConnectionListDto, ConnectionWriteError>> {
    const saved =
      input.id === undefined ? undefined : await this.#row(input.id);
    if (input.id !== undefined && saved?.kind !== "endpoint") {
      return err({ type: "CONNECTION_NOT_FOUND" });
    }
    const id = saved?.id ?? newConnectionId();
    const credentials = this.deps.modelCredentials;

    const written = await this.#write(actor, async (tx) => {
      if (saved !== undefined) await credentials.lock(tx, id);
      const [current] =
        saved === undefined
          ? []
          : await tx
              .select({ baseUrl: modelConnectionTable.baseUrl })
              .from(modelConnectionTable)
              .where(eq(modelConnectionTable.id, id))
              .for("no key update");
      if (saved !== undefined && current === undefined) {
        return err({ type: "CONNECTION_NOT_FOUND" });
      }
      const moved =
        current?.baseUrl != null &&
        !isSameOrigin(current.baseUrl, input.baseUrl);
      if (await nameTaken(tx, input.name, saved?.id)) {
        return err({ type: "DUPLICATE_NAME" });
      }
      if (saved === undefined) {
        await lockKind(tx, "endpoint");
        if ((await countKind(tx, "endpoint")) >= CONNECTIONS_PER_KIND_MAX) {
          return err({ type: "TOO_MANY_CONNECTIONS" });
        }
        await tx.insert(modelConnectionTable).values({
          id,
          kind: "endpoint",
          name: input.name,
          capacityWeight: input.capacityWeight ?? 1,
          baseUrl: input.baseUrl,
          models: input.models,
        });
      } else {
        await tx
          .update(modelConnectionTable)
          .set({
            name: input.name,
            ...(input.capacityWeight === undefined
              ? {}
              : { capacityWeight: input.capacityWeight }),
            baseUrl: input.baseUrl,
            models: input.models,
            updatedAt: new Date(),
          })
          .where(eq(modelConnectionTable.id, id));
      }
      if (input.clearKey === true || moved) await credentials.remove(tx, id);
      if (input.key !== undefined) {
        await credentials.put(tx, id, { type: "api_key", key: input.key });
      }
      return ok(undefined);
    });
    if (written.isErr()) return err(written.error);
    await this.reload();
    return ok(await this.list());
  }

  async saveProviderKey(
    input: ProviderKeySaveInput,
    actor?: ScopeActor,
  ): Promise<Result<ModelConnectionListDto, ConnectionWriteError>> {
    const credentials = this.deps.modelCredentials;
    const editing = input.id;
    const id = editing ?? newConnectionId();
    if (
      editing !== undefined &&
      input.kind === "kimi-coding" &&
      input.key !== undefined
    ) {
      const current = await this.#row(editing);
      if (current?.kind !== input.kind) {
        return err({ type: "CONNECTION_NOT_FOUND" });
      }
      if (!(await this.#testProviderKey(input.kind, input.key))) {
        return err({ type: "KEY_TEST_FAILED" });
      }
    }
    const written = await this.#write(actor, async (tx) => {
      if (editing === undefined) {
        await lockKind(tx, input.kind);
      } else {
        await credentials.lock(tx, editing);
        const [current] = await tx
          .select({ kind: modelConnectionTable.kind })
          .from(modelConnectionTable)
          .where(eq(modelConnectionTable.id, editing))
          .for("no key update");
        if (current?.kind !== input.kind) {
          return err({ type: "CONNECTION_NOT_FOUND" });
        }
      }
      if (await nameTaken(tx, input.name, editing)) {
        return err({ type: "DUPLICATE_NAME" });
      }
      if (editing === undefined) {
        if ((await countKind(tx, input.kind)) >= CONNECTIONS_PER_KIND_MAX) {
          return err({ type: "TOO_MANY_CONNECTIONS" });
        }
        await tx.insert(modelConnectionTable).values({
          id,
          kind: input.kind,
          name: input.name,
          capacityWeight: input.capacityWeight ?? 1,
        });
      } else {
        await tx
          .update(modelConnectionTable)
          .set({
            name: input.name,
            ...(input.capacityWeight === undefined
              ? {}
              : { capacityWeight: input.capacityWeight }),
            updatedAt: new Date(),
          })
          .where(eq(modelConnectionTable.id, id));
      }
      if (input.key !== undefined) {
        await credentials.put(tx, id, { type: "api_key", key: input.key });
      }
      return ok(undefined);
    });
    if (written.isErr()) return err(written.error);
    await this.reload();
    return ok(await this.list());
  }

  async rename(
    input: ModelConnectionRenameInput,
    actor?: ScopeActor,
  ): Promise<Result<ModelConnectionListDto, ConnectionWriteError>> {
    const written = await this.#write(actor, async (tx) => {
      if (await nameTaken(tx, input.name, input.id)) {
        return err({ type: "DUPLICATE_NAME" });
      }
      const updated = await tx
        .update(modelConnectionTable)
        .set({
          name: input.name,
          ...(input.capacityWeight === undefined
            ? {}
            : { capacityWeight: input.capacityWeight }),
          updatedAt: new Date(),
        })
        .where(eq(modelConnectionTable.id, input.id))
        .returning({ id: modelConnectionTable.id });
      return updated.length === 0
        ? err({ type: "CONNECTION_NOT_FOUND" })
        : ok(undefined);
    });
    if (written.isErr()) return err(written.error);
    await this.reload();
    return ok(await this.list());
  }

  async remove(
    id: ModelConnectionId,
    actor?: ScopeActor,
  ): Promise<
    Result<
      ModelConnectionListDto,
      ConnectionNotFound | { type: "NOT_ADMINISTRATOR" }
    >
  > {
    const credentials = this.deps.modelCredentials;
    const deleted = await this.deps.database.transaction(async (tx) => {
      if (actor !== undefined && !(await hasAdministration(tx, actor)))
        return undefined;
      await credentials.remove(tx, id);
      return tx
        .delete(modelConnectionTable)
        .where(eq(modelConnectionTable.id, id))
        .returning({ kind: modelConnectionTable.kind });
    });
    if (deleted === undefined) return err({ type: "NOT_ADMINISTRATOR" });
    const [removed] = deleted;
    if (removed === undefined) return err({ type: "CONNECTION_NOT_FOUND" });
    await this.reload();
    if (removed.kind === "anthropic") {
      await rm(claudeConfigDir(this.#runtime(), id), {
        recursive: true,
        force: true,
      }).catch((error: unknown) => {
        this.deps.logger.warn(
          { err: error, connection: id },
          "The Claude Code folder of a removed connection could not be deleted",
        );
      });
    }
    return ok(await this.list());
  }

  async listEndpointModels(
    input: EndpointModelListInput,
  ): Promise<Result<EndpointModelListDto, ConnectionNotFound>> {
    const draftKey = await this.#draftKey(input);
    if (draftKey.isErr()) return err(draftKey.error);
    const key = draftKey.value;
    const result = await fetchEndpointModelIds(input.baseUrl, key);
    if (result.ok || result.detail === null) return ok(result);
    return ok({
      ...result,
      detail: redact(result.detail, key === undefined ? [] : [key]),
    });
  }

  async testEndpoint(
    input: EndpointTestInput,
  ): Promise<Result<ModelConnectionTestDto, ConnectionNotFound>> {
    const draftKey = await this.#draftKey(input);
    if (draftKey.isErr()) return err(draftKey.error);
    const key = draftKey.value;
    const credentials = new InMemoryCredentialStore();
    if (key !== undefined) {
      const apiKey = key;
      await credentials.modify(DRAFT_ID, () =>
        Promise.resolve({ type: "api_key", key: apiKey }),
      );
    }
    const models = createModels({
      credentials,
      authContext: storedCredentialsOnly,
    });
    models.setProvider(
      connectionProvider(
        {
          id: DRAFT_ID,
          kind: "endpoint",
          name: "Draft",
          baseUrl: input.baseUrl,
          models: input.models,
        },
        this.#runtime(),
      ),
    );
    const [model] = models.getModels(DRAFT_ID);
    if (model === undefined) {
      return ok({ ok: false, model: null, reason: "noModel", detail: null });
    }
    return ok(
      await runConnectionTest(models, model, () =>
        Promise.resolve(key === undefined ? [] : [key]),
      ),
    );
  }

  async test(
    id: ModelConnectionId,
  ): Promise<Result<ModelConnectionTestDto, ConnectionNotFound>> {
    const row = await this.#row(id);
    const spec = row === undefined ? undefined : toSpec(row);
    if (spec === undefined) return err({ type: "CONNECTION_NOT_FOUND" });
    const credentials = this.deps.modelCredentials;
    const models = createModels({
      credentials,
      authContext: storedCredentialsOnly,
    });
    models.setProvider(
      connectionProvider(spec, this.#runtime(), this.#catalogs.runtime(spec)),
    );
    const model = pickTestModel(
      await this.#catalog(models, id),
      testModelIds(spec.kind),
    );
    if (model === undefined) {
      return ok({ ok: false, model: null, reason: "noModel", detail: null });
    }
    const before = await credentials.read(id);
    return ok(
      await runConnectionTest(models, model, async () => [
        ...secretsOf(before),
        ...secretsOf(await credentials.read(id)),
      ]),
    );
  }

  async #testProviderKey(kind: "kimi-coding", key: string): Promise<boolean> {
    const credentials = new InMemoryCredentialStore();
    await credentials.modify(DRAFT_ID, () =>
      Promise.resolve({ type: "api_key", key }),
    );
    const models = createModels({
      credentials,
      authContext: storedCredentialsOnly,
    });
    models.setProvider(
      connectionProvider(
        { id: DRAFT_ID, kind, name: "Draft" },
        this.#runtime(),
      ),
    );
    const model = pickTestModel(models.getModels(DRAFT_ID), testModelIds(kind));
    if (model === undefined) return false;
    return (
      await runConnectionTest(models, model, () => Promise.resolve([key]))
    ).ok;
  }

  async #catalog(
    models: Models,
    id: ModelConnectionId,
  ): Promise<readonly Model<Api>[]> {
    const provider = models.getProvider(id);
    if (provider === undefined) return [];
    const all = models.getModels(id);
    if (provider.filterModels === undefined) return all;
    const credential = await this.deps.modelCredentials.read(id);
    return provider.filterModels(all, credential);
  }

  async #row(id: ModelConnectionId): Promise<ConnectionRow | undefined> {
    const [row] = await this.deps.database
      .select()
      .from(modelConnectionTable)
      .where(eq(modelConnectionTable.id, id));
    return row;
  }

  async #draftKey(input: {
    id?: ModelConnectionId | undefined;
    baseUrl: string;
    key?: string | undefined;
    clearKey?: boolean | undefined;
  }): Promise<Result<string | undefined, ConnectionNotFound>> {
    if (input.key !== undefined) return ok(input.key);
    if (input.clearKey === true || input.id === undefined) return ok(undefined);
    return this.#savedKey(input.id, input.baseUrl);
  }

  async #savedKey(
    id: ModelConnectionId,
    baseUrl: string,
  ): Promise<Result<string | undefined, ConnectionNotFound>> {
    const row = await this.#row(id);
    if (row?.kind !== "endpoint") return err({ type: "CONNECTION_NOT_FOUND" });
    if (row.baseUrl === null || !isSameOrigin(row.baseUrl, baseUrl)) {
      return ok(undefined);
    }
    const stored = await this.deps.modelCredentials.read(id);
    return ok(stored?.type === "api_key" ? stored.key : undefined);
  }

  async #write(
    actor: ScopeActor | undefined,
    run: (tx: Transaction) => Promise<Result<void, ConnectionWriteError>>,
  ): Promise<Result<void, ConnectionWriteError>> {
    try {
      return await this.deps.database.transaction(async (tx) =>
        actor !== undefined && !(await hasAdministration(tx, actor))
          ? err({ type: "NOT_ADMINISTRATOR" } as const)
          : run(tx),
      );
    } catch (error) {
      if (isUniqueViolation(error)) return err({ type: "DUPLICATE_NAME" });
      throw error;
    }
  }
}

export async function nameTaken(
  tx: Transaction,
  name: string,
  except: ModelConnectionId | undefined,
): Promise<boolean> {
  const rows = await tx
    .select({ id: modelConnectionTable.id })
    .from(modelConnectionTable)
    .where(sql`lower(${modelConnectionTable.name}) = lower(${name})`);
  return rows.some((row) => row.id !== except);
}

export async function countKind(
  tx: Transaction,
  kind: ModelConnectionKind,
): Promise<number> {
  const rows = await tx
    .select({ id: modelConnectionTable.id })
    .from(modelConnectionTable)
    .where(eq(modelConnectionTable.kind, kind));
  return rows.length;
}

export async function lockKind(
  tx: Transaction,
  kind: ModelConnectionKind,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`model_connection_kind:${kind}`}, 0))`,
  );
}

export function isUniqueViolation(error: unknown): boolean {
  return hasPostgresErrorCode(error, "23505");
}

function secretsOf(credential: Credential | undefined): string[] {
  if (credential === undefined) return [];
  if (credential.type === "oauth")
    return [credential.access, credential.refresh];
  return credential.key === undefined ? [] : [credential.key];
}

function authMethod(
  type: "api_key" | "oauth" | undefined,
): ModelConnectionAuthMethod | null {
  if (type === "oauth") return "oauth";
  if (type === "api_key") return "apiKey";
  return null;
}

function status(
  kind: ModelConnectionKind,
  type: "api_key" | "oauth" | undefined,
  unreadable: boolean,
): ModelConnectionStatus {
  if (unreadable) return "credentialUnreadable";
  if (kind === "endpoint") return type === "api_key" ? "keyStored" : "noKey";
  const method = authMethod(type);
  if (method === null) return "authenticationRequired";
  const allowed: readonly ModelConnectionAuthMethod[] =
    MODEL_CONNECTION_KINDS[kind].authMethods;
  if (!allowed.includes(method)) return "credentialUnreadable";
  return method === "oauth" ? "signedIn" : "keyStored";
}

export function toSpec(row: ConnectionRow): ConnectionSpec | undefined {
  const kind = ModelConnectionKind.safeParse(row.kind);
  if (!kind.success) return undefined;
  switch (kind.data) {
    case "anthropic":
      return { id: row.id, kind: "anthropic", name: row.name };
    case "endpoint":
      return {
        id: row.id,
        kind: "endpoint",
        name: row.name,
        baseUrl: row.baseUrl ?? "",
        models: row.models ?? [],
      };
    default:
      return { id: row.id, kind: kind.data, name: row.name };
  }
}

export function syncProviders(
  models: MutableModels,
  connections: readonly ConnectionSpec[],
  runtime: ClaudeCodeRuntime,
  catalog?: (spec: ConnectionSpec) => RuntimeCatalog | undefined,
) {
  const wanted = new Set(connections.map((connection) => connection.id));
  for (const provider of models.getProviders()) {
    if (
      !ModelConnectionId.safeParse(provider.id).success ||
      !wanted.has(provider.id as ModelConnectionId)
    ) {
      models.deleteProvider(provider.id);
    }
  }
  for (const connection of connections) {
    models.setProvider(
      connectionProvider(connection, runtime, catalog?.(connection)),
    );
  }
}
