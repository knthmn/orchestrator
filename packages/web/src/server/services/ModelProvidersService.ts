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
  type ModelConnectionListDto,
  ModelConnectionId,
  type ModelConnectionKind,
  type ModelConnectionRenameInput,
  type ModelConnectionStatus,
  type ModelConnectionTestDto,
} from "@/definitions/modelConnection.defn";
import type { Cradle } from "@/server/cradle";
import {
  hasPostgresErrorCode,
  type Transaction,
} from "@/server/database/database";
import { modelConnectionTable } from "@/server/database/models.schema";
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

export type ConnectionNotFound = { type: "CONNECTION_NOT_FOUND" };
export type ConnectionWriteError =
  | ConnectionNotFound
  | { type: "DUPLICATE_NAME" }
  | { type: "TOO_MANY_CONNECTIONS" };

const DRAFT_ID: ModelConnectionId = "conn-draft0000000";
const CLAUDE_STATUS_TTL_MS = 60_000;
const SUBSCRIPTION_TEST_MODEL = "claude-haiku-4-5-20251001";

type ConnectionRow = typeof modelConnectionTable.$inferSelect;

export class ModelProvidersService {
  readonly #models: MutableModels;
  #loaded: Promise<void> | undefined;
  #claudeStatus:
    | { expires: number; status: Promise<ClaudeCodeStatusDto> }
    | undefined;
  readonly #reloadListeners: (() => Promise<void>)[] = [];

  constructor(private deps: Cradle) {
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

  async reload(): Promise<void> {
    const rows = await this.deps.database.select().from(modelConnectionTable);
    syncProviders(this.#models, rows.map(toSpec), this.#runtime());
    for (const listener of this.#reloadListeners) await listener();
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
    const connections = rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      name: row.name,
      status: status(row, stored.get(row.id), unreadable.has(row.id)),
      endpoint:
        row.kind === "endpoint" && row.baseUrl !== null && row.models !== null
          ? { baseUrl: row.baseUrl, models: row.models }
          : null,
      models: models
        .getModels(row.id)
        .map((model) => ({
          id: model.id,
          name: model.name,
          thinkingLevels: getSupportedThinkingLevels(model),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    }));
    return {
      connections,
      claudeCode: await this.#claudeCodeStatus(),
    };
  }

  async saveEndpoint(
    input: EndpointSaveInput,
  ): Promise<Result<ModelConnectionListDto, ConnectionWriteError>> {
    const saved =
      input.id === undefined ? undefined : await this.#row(input.id);
    if (input.id !== undefined && saved?.kind !== "endpoint") {
      return err({ type: "CONNECTION_NOT_FOUND" });
    }
    const id = saved?.id ?? newConnectionId();
    const credentials = this.deps.modelCredentials;

    const written = await this.#write(async (tx) => {
      const [current] =
        saved === undefined
          ? []
          : await tx
              .select({ baseUrl: modelConnectionTable.baseUrl })
              .from(modelConnectionTable)
              .where(eq(modelConnectionTable.id, id))
              .for("update");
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
        if ((await countKind(tx, "endpoint")) >= CONNECTIONS_PER_KIND_MAX) {
          return err({ type: "TOO_MANY_CONNECTIONS" });
        }
        await tx.insert(modelConnectionTable).values({
          id,
          kind: "endpoint",
          name: input.name,
          baseUrl: input.baseUrl,
          models: input.models,
        });
      } else {
        await tx
          .update(modelConnectionTable)
          .set({
            name: input.name,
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

  async rename(
    input: ModelConnectionRenameInput,
  ): Promise<Result<ModelConnectionListDto, ConnectionWriteError>> {
    const written = await this.#write(async (tx) => {
      if (await nameTaken(tx, input.name, input.id)) {
        return err({ type: "DUPLICATE_NAME" });
      }
      const updated = await tx
        .update(modelConnectionTable)
        .set({ name: input.name, updatedAt: new Date() })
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
  ): Promise<Result<ModelConnectionListDto, ConnectionNotFound>> {
    const deleted = await this.deps.database
      .delete(modelConnectionTable)
      .where(eq(modelConnectionTable.id, id))
      .returning({ id: modelConnectionTable.id });
    if (deleted.length === 0) return err({ type: "CONNECTION_NOT_FOUND" });
    await this.reload();
    await rm(claudeConfigDir(this.#runtime(), id), {
      recursive: true,
      force: true,
    }).catch((error: unknown) => {
      this.deps.logger.warn(
        { err: error, connection: id },
        "The Claude Code folder of a removed connection could not be deleted",
      );
    });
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
    if (row === undefined) return err({ type: "CONNECTION_NOT_FOUND" });
    const credentials = this.deps.modelCredentials;
    const models = createModels({
      credentials,
      authContext: storedCredentialsOnly,
    });
    models.setProvider(connectionProvider(toSpec(row), this.#runtime()));
    const model = testModel(models, row);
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
    run: (tx: Transaction) => Promise<Result<void, ConnectionWriteError>>,
  ): Promise<Result<void, ConnectionWriteError>> {
    try {
      return await this.deps.database.transaction(run);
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

export function isUniqueViolation(error: unknown): boolean {
  return hasPostgresErrorCode(error, "23505");
}

function testModel(models: Models, row: ConnectionRow): Model<Api> | undefined {
  if (row.kind === "anthropic") {
    return (
      models.getModel(row.id, SUBSCRIPTION_TEST_MODEL) ??
      models.getModels(row.id)[0]
    );
  }
  return models.getModels(row.id)[0];
}

function secretsOf(credential: Credential | undefined): string[] {
  if (credential === undefined) return [];
  if (credential.type === "oauth")
    return [credential.access, credential.refresh];
  return credential.key === undefined ? [] : [credential.key];
}

function status(
  row: ConnectionRow,
  type: "api_key" | "oauth" | undefined,
  unreadable: boolean,
): ModelConnectionStatus {
  if (unreadable) return "credentialUnreadable";
  if (row.kind === "anthropic") {
    return type === "oauth" ? "signedIn" : "credentialUnreadable";
  }
  return type === "api_key" ? "keyStored" : "noKey";
}

export function toSpec(row: ConnectionRow): ConnectionSpec {
  if (row.kind === "anthropic") {
    return { id: row.id, kind: "anthropic", name: row.name };
  }
  return {
    id: row.id,
    kind: "endpoint",
    name: row.name,
    baseUrl: row.baseUrl ?? "",
    models: row.models ?? [],
  };
}

export function syncProviders(
  models: MutableModels,
  connections: readonly ConnectionSpec[],
  runtime: ClaudeCodeRuntime,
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
    models.setProvider(connectionProvider(connection, runtime));
  }
}
