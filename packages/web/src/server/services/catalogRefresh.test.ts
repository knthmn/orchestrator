import type { Api, Model } from "@earendil-works/pi-ai";
import { asValue, type AwilixContainer } from "awilix";
import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type {
  ModelConnectionId,
  ModelConnectionListDto,
} from "@/definitions/modelConnection.defn";
import type { PoolEntry } from "@/definitions/modelPool.defn";
import type { Cradle } from "@/server/cradle";
import {
  modelCatalogTable,
  modelConnectionTable,
  modelPoolPickTable,
  modelPoolTable,
} from "@/server/database/models.schema";
import {
  fetchClaudeCatalog,
  type ClaudeCatalog,
} from "@/server/models/claudeCatalog";
import * as cliStatus from "@/server/models/claudeCodeStatus";
import { fetchPiCatalog } from "@/server/models/piCatalog";
import { ModelCatalogService } from "@/server/services/ModelCatalogService";
import { ModelPoolsService } from "@/server/services/ModelPoolsService";
import { ModelProvidersService } from "@/server/services/ModelProvidersService";
import { createFakeClaude } from "@/server/testFakeClaude";
import { useTestDependencies } from "@/server/testUtils";

vi.mock(import("@/server/models/piCatalog"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchPiCatalog: vi.fn(),
}));

vi.mock(import("@/server/models/claudeCatalog"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchClaudeCatalog: vi.fn(),
}));

const A: ModelConnectionId = "conn-catalog0000a";
const B: ModelConnectionId = "conn-catalog0000b";
const fresh: Model<Api> = {
  id: "synthetic-chat",
  name: "Synthetic Chat",
  provider: "openai-codex",
  api: "openai-codex-responses",
  baseUrl: "https://chatgpt.com/backend-api",
  reasoning: true,
  input: ["text"],
  contextWindow: 64_000,
  maxTokens: 8_000,
  cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 },
};
const snapshot = {
  unchanged: false as const,
  models: [fresh],
  etag: '"first"',
  version: "1.0.0",
};
const fetchCatalog = vi.mocked(fetchPiCatalog);

function newProviders(container: AwilixContainer<Cradle>) {
  const scope = container.createScope();
  scope.register({
    modelCatalog: asValue(new ModelCatalogService(scope.cradle)),
  });
  return new ModelProvidersService(scope.cradle);
}

function row(list: ModelConnectionListDto, id: ModelConnectionId) {
  const connection = list.connections.find((item) => item.id === id);
  if (connection === undefined) throw new Error("Connection missing from list");
  return connection;
}

describe("public supplier catalog refresh", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const database = () => getContainer().resolve("database");
  let service: ModelProvidersService;

  beforeEach(async () => {
    fetchCatalog.mockReset();
    await nukeAppState();
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: A, kind: "openai-codex", name: "First" },
        { id: B, kind: "openai-codex", name: "Second" },
      ]);
    service = newProviders(getContainer());
  });

  afterEach(() => vi.unstubAllGlobals());

  async function refresh(id = A) {
    return (await service.refreshCatalog(id))._unsafeUnwrap();
  }

  it("coalesces public discovery and publishes to both unsigned connections without testing inference", async () => {
    const inference = vi.fn(() =>
      Promise.resolve(new Response(null, { status: 403 })),
    );
    vi.stubGlobal("fetch", inference);
    const bundled = await service.list();
    expect(row(bundled, A).models.map((model) => model.id)).not.toContain(
      fresh.id,
    );
    expect(fetchCatalog).not.toHaveBeenCalled();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fetchCatalog.mockImplementation(async () => {
      await gate;
      return snapshot;
    });
    const updates = Promise.all([refresh(A), refresh(B)]);
    try {
      await vi.waitFor(() => {
        expect(fetchCatalog).toHaveBeenCalled();
      });
    } finally {
      release();
    }
    const results = await updates;
    const registry = await service.models();
    for (const id of [A, B]) {
      for (const list of results) {
        const connection = row(list, id);
        expect(connection.catalog?.checkedAt).toEqual(expect.any(String));
        expect(
          connection.models.find((model) => model.id === fresh.id)?.name,
        ).toBe(fresh.name);
        expect(connection).toMatchObject({
          status: "authenticationRequired",
          credential: null,
          catalog: {
            source: "pi",
            version: snapshot.version,
            error: null,
            empty: false,
          },
        });
      }
      expect(registry.getModel(id, fresh.id)).toMatchObject({
        provider: id,
        api: fresh.api,
        contextWindow: fresh.contextWindow,
        cost: fresh.cost,
      });
    }
    expect(fetchCatalog).toHaveBeenCalledOnce();
    expect(inference).not.toHaveBeenCalled();
  });

  it.each(["create", "update"] as const)(
    "serializes pool %s with catalog publication before validating new selections",
    async (operation) => {
      fetchCatalog.mockResolvedValueOnce(snapshot);
      await refresh();
      const cradle = getContainer().cradle;
      const pools = new ModelPoolsService({
        database: cradle.database,
        logger: cradle.logger,
        modelQuota: cradle.modelQuota,
        modelProviders: service,
      });
      const poolId = await pools.defaultPoolId();
      const entries: PoolEntry[] = [
        {
          target: { kind: "connection", connectionId: A },
          modelId: fresh.id,
          thinkingLevel: "high",
        },
      ];
      const reload = service.reload.bind(service);
      const publishing = Promise.withResolvers<undefined>();
      const release = Promise.withResolvers<undefined>();
      const barrier = vi
        .spyOn(service, "reload")
        .mockImplementationOnce(async () => {
          publishing.resolve(undefined);
          await release.promise;
          await reload();
        });
      fetchCatalog.mockResolvedValueOnce({ unchanged: false, models: [] });
      const publication = refresh();
      try {
        await publishing.promise;
        const input = { name: "Attempted selection", entries };
        const enqueue = vi.spyOn(service, "withCatalogWrite");
        try {
          const save =
            operation === "create"
              ? pools.create(input)
              : pools.update(poolId, input);
          expect(enqueue).toHaveBeenCalledOnce();
          release.resolve(undefined);
          const [saved, published] = await Promise.all([save, publication]);
          expect(saved._unsafeUnwrapErr()).toEqual({ type: "MODEL_NOT_FOUND" });
          expect(
            row(published, A).models.some((model) => model.id === fresh.id),
          ).toBe(false);
          expect(
            await database()
              .select({ entries: modelPoolTable.entries })
              .from(modelPoolTable),
          ).toEqual([{ entries: [] }]);
        } finally {
          enqueue.mockRestore();
        }
      } finally {
        release.resolve(undefined);
        await publication;
        barrier.mockRestore();
      }
    },
  );

  it("restores the cached catalog and accepts unchanged after restart without losing model metadata", async () => {
    fetchCatalog.mockResolvedValueOnce(snapshot);
    const saved = row(await refresh(), A);
    const checkedAt = saved.catalog?.checkedAt;
    if (!checkedAt) throw new Error("Missing successful check time");
    fetchCatalog.mockClear();
    service = newProviders(getContainer());
    expect((await service.models()).getModel(B, fresh.id)).toMatchObject({
      provider: B,
      maxTokens: fresh.maxTokens,
    });
    expect(row(await service.list(), B)).toMatchObject({
      catalog: saved.catalog,
      models: saved.models,
    });
    expect(fetchCatalog).not.toHaveBeenCalled();
    fetchCatalog.mockResolvedValueOnce({ unchanged: true });
    const checked = row(await refresh(B), B);
    expect(fetchCatalog).toHaveBeenCalledExactlyOnceWith(
      "openai-codex",
      snapshot.etag,
    );
    expect(checked).toMatchObject({
      models: saved.models,
      catalog: { error: null, version: snapshot.version },
    });
    expect(Date.parse(checked.catalog?.checkedAt ?? "")).toBeGreaterThan(
      Date.parse(checkedAt),
    );
  });

  it("cannot mark bundled data fresh on an unbacked unchanged response", async () => {
    const initial = row(await service.list(), A);
    fetchCatalog.mockResolvedValueOnce({ unchanged: true });
    expect(row(await refresh(), A)).toMatchObject({
      models: initial.models,
      catalog: { checkedAt: null, error: "failed", empty: false },
    });
  });

  it("retains the last successful check after a source failure without leaking source output", async () => {
    fetchCatalog.mockResolvedValueOnce(snapshot);
    const saved = row(await refresh(), A);
    fetchCatalog.mockRejectedValueOnce(new Error("private-response-sentinel"));
    const failed = await refresh();
    expect(row(failed, A)).toMatchObject({
      models: saved.models,
      catalog: {
        checkedAt: saved.catalog?.checkedAt,
        error: "failed",
        version: snapshot.version,
      },
    });
    expect((await service.models()).getModel(A, fresh.id)).toMatchObject({
      name: fresh.name,
    });
    expect(JSON.stringify(failed)).not.toContain("private-response-sentinel");
  });

  it("rolls back the published body and check time when registry reload fails", async () => {
    fetchCatalog.mockResolvedValueOnce(snapshot);
    const saved = row(await refresh(), A);
    const candidate = { ...fresh, id: "synthetic-rejected" };
    fetchCatalog.mockResolvedValueOnce({
      unchanged: false,
      models: [candidate],
      version: "2.0.0",
    });
    const reload = service.reload.bind(service);
    const publish = vi
      .spyOn(service, "reload")
      .mockImplementationOnce(async () => {
        await reload();
        throw new Error("Synthetic reload failure");
      });
    try {
      const failed = row(await refresh(), A);
      expect(publish).toHaveBeenCalledTimes(2);
      expect(failed.catalog?.error).toBe("failed");
      for (const instance of [service, newProviders(getContainer())]) {
        const registry = await instance.models();
        expect(registry.getModel(A, candidate.id)).toBeUndefined();
        expect(registry.getModel(A, fresh.id)?.name).toBe(fresh.name);
        expect(row(await instance.list(), A)).toMatchObject({
          models: saved.models,
          catalog: {
            checkedAt: saved.catalog?.checkedAt,
            version: snapshot.version,
          },
        });
      }
    } finally {
      publish.mockRestore();
    }
  });

  it("distinguishes an empty catalog from failure, retaining exactly the dynamic models in use", async () => {
    const bundled = row(await service.list(), A).models;
    const picked = { ...fresh, id: "synthetic-picked" };
    const unused = { ...fresh, id: "synthetic-unused" };
    fetchCatalog.mockResolvedValueOnce({
      ...snapshot,
      models: [fresh, picked, unused],
    });
    await refresh();
    const poolId = "37a324c9-91e2-4de3-a14c-ddbe367c9b08";
    const entries: PoolEntry[] = [
      {
        target: { kind: "connection", connectionId: A },
        modelId: fresh.id,
        thinkingLevel: "high",
      },
    ];
    const pick = {
      poolId,
      connectionId: B,
      sessionKey: "test-session",
      modelId: picked.id,
    };
    await database()
      .insert(modelPoolTable)
      .values({ id: poolId, name: "Pinned", isDefault: false, entries });
    await database().insert(modelPoolPickTable).values(pick);
    fetchCatalog.mockResolvedValueOnce({ unchanged: false, models: [] });
    const empty = await refresh();
    const registry = await service.models();
    for (const [id, referenced] of [
      [A, fresh.id],
      [B, picked.id],
    ] as const) {
      expect(row(empty, id).catalog).toMatchObject({
        empty: true,
        error: null,
        retained: [referenced],
      });
      expect(row(empty, id).models).toEqual(expect.arrayContaining(bundled));
      expect(row(empty, id).models.map((model) => model.id)).not.toContain(
        unused.id,
      );
      expect(registry.getModel(id, referenced)).toMatchObject({
        reasoning: true,
        contextWindow: fresh.contextWindow,
      });
      expect(registry.getModel(id, unused.id)).toBeUndefined();
    }
    expect(
      await database()
        .select({ entries: modelPoolTable.entries })
        .from(modelPoolTable),
    ).toEqual([{ entries }]);
    expect(await database().select().from(modelPoolPickTable)).toMatchObject([
      pick,
    ]);
    const cradle = getContainer().cradle;
    const pools = new ModelPoolsService({
      database: cradle.database,
      logger: cradle.logger,
      modelQuota: cradle.modelQuota,
      modelProviders: service,
    });
    expect(
      (
        await pools.create({ name: "New selection", entries })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "MODEL_NOT_FOUND" });
  });
});

function cliCatalog(id: ModelConnectionId): ClaudeCatalog {
  const first = id === A;
  const resolvedModel = first ? "synthetic-first" : "synthetic-second";
  const effort = first ? "low" : "high";
  return {
    models: [
      {
        ...fresh,
        api: "claude-code-stream-json",
        baseUrl: "process://claude-code",
        provider: id,
        id: "default",
        name: resolvedModel,
        thinkingLevelMap: {
          minimal: null,
          low: first ? effort : null,
          medium: null,
          high: first ? null : effort,
        },
      },
    ],
    routes: {
      default: {
        value: "default",
        resolvedModel,
        adaptive: true,
        disabled: true,
        nativeToolChanges: false,
        efforts: [effort],
      },
    },
    incomplete: [`${resolvedModel}-incomplete`],
    version: "9.9.9",
  };
}

describe("Claude Code catalog refresh", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const claude = createFakeClaude();
  const discover = vi.mocked(fetchClaudeCatalog);
  let service: ModelProvidersService;

  async function signIn(id: ModelConnectionId, access: string) {
    const replaced =
      await getContainer().cradle.modelCredentials.replaceExisting(id, {
        type: "oauth",
        access,
        refresh: "synthetic-refresh",
        expires: Date.now() + 3_600_000,
      });
    expect(replaced).toBe(true);
  }

  beforeEach(async () => {
    await nukeAppState();
    getContainer().register({ claudeCommand: asValue(claude.command) });
    await getContainer()
      .cradle.database.insert(modelConnectionTable)
      .values([
        { id: A, kind: "anthropic", name: "First CLI" },
        { id: B, kind: "anthropic", name: "Second CLI" },
      ]);
    await signIn(A, "synthetic-access-first");
    await signIn(B, "synthetic-access-second");
    service = newProviders(getContainer());
    discover
      .mockReset()
      .mockImplementation(({ id }) => Promise.resolve(cliCatalog(id)));
  });

  async function refresh(id: ModelConnectionId) {
    return (await service.refreshCatalog(id))._unsafeUnwrap();
  }

  it("keeps the same CLI alias isolated by connection, including routes and capabilities after restart", async () => {
    await Promise.all([refresh(A), refresh(B)]);
    expect(
      discover.mock.calls
        .map(([{ id }, , token]) => [id, token] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    ).toEqual([
      [A, "synthetic-access-first"],
      [B, "synthetic-access-second"],
    ]);
    const snapshots = await getContainer()
      .cradle.database.select()
      .from(modelCatalogTable);
    for (const id of [A, B]) {
      expect(
        snapshots.find((item) => item.connectionId === id)?.snapshot.routes,
      ).toEqual(cliCatalog(id).routes);
    }
    for (const instance of [service, newProviders(getContainer())]) {
      const list = await instance.list();
      const registry = await instance.models();
      for (const id of [A, B]) {
        const name = id === A ? "synthetic-first" : "synthetic-second";
        expect(row(list, id)).toMatchObject({
          catalog: {
            source: "claude",
            incomplete: [`${name}-incomplete`],
            error: null,
          },
          models: [
            {
              id: "default",
              name,
              thinkingLevels: ["off", id === A ? "low" : "high"],
            },
          ],
        });
        expect(registry.getModel(id, "default")).toMatchObject({
          name,
          provider: id,
        });
        expect(registry.getModel(id, `${name}-incomplete`)).toBeUndefined();
      }
      expect(JSON.stringify(list)).not.toContain("synthetic-access-");
    }
    expect(discover).toHaveBeenCalledTimes(2);
    expect(claude.calls()).toEqual([]);
  });

  it("keeps a pool's resolved Claude model when the default alias changes identity", async () => {
    await refresh(A);
    const db = getContainer().cradle.database;
    const entries: PoolEntry[] = [
      {
        target: { kind: "connection", connectionId: A },
        modelId: "default",
        thinkingLevel: "low",
      },
    ];
    await db.insert(modelPoolTable).values({
      id: "40d73385-af48-402a-a413-77cc3fc841cb",
      name: "Pinned CLI",
      isDefault: false,
      entries,
    });
    const first = cliCatalog(A);
    const priorRoute = first.routes["default"];
    if (!priorRoute) throw new Error("Missing default route");
    const replacement = "synthetic-replacement";
    discover.mockResolvedValueOnce({
      ...first,
      models: first.models.map((model) => ({ ...model, name: replacement })),
      routes: { default: { ...priorRoute, resolvedModel: replacement } },
    });
    const updated = row(await refresh(A), A);
    expect(updated.catalog).toMatchObject({
      retained: ["default"],
      error: null,
    });
    expect((await service.models()).getModel(A, "default")).toEqual(
      first.models[0],
    );
    expect(service.resolvedClaudeModel(A, "default")).toBe(
      priorRoute.resolvedModel,
    );
    const [stored] = await db.select().from(modelCatalogTable);
    expect(stored?.snapshot.routes["default"]?.resolvedModel).toBe(replacement);
    expect(stored?.snapshot.retained[A]?.routes["default"]).toEqual({
      ...priorRoute,
      unavailable: true,
    });
    expect(
      await db.select({ entries: modelPoolTable.entries }).from(modelPoolTable),
    ).toEqual([{ entries }]);
  });

  it("retains a referenced exact CLI route without disabling it when discovery returns empty", async () => {
    const source = cliCatalog(A);
    const prior = source.routes["default"];
    const alias = source.models[0];
    if (!prior || !alias) throw new Error("Missing default route");
    const modelId = prior.resolvedModel;
    const exact = { ...prior, value: modelId };
    const model = { ...alias, id: modelId };
    discover.mockResolvedValueOnce({
      models: [model],
      routes: { [modelId]: exact },
      incomplete: [],
    });
    await refresh(A);
    const db = getContainer().cradle.database;
    await db.insert(modelPoolTable).values({
      id: "ac86d96c-d9f4-4b24-b37c-50602515af65",
      name: "Exact route",
      isDefault: false,
      entries: [
        {
          target: { kind: "connection", connectionId: A },
          modelId,
          thinkingLevel: "low",
        },
      ],
    });
    discover.mockResolvedValueOnce({ models: [], routes: {}, incomplete: [] });
    const empty = row(await refresh(A), A);
    expect(empty.catalog).toMatchObject({
      empty: true,
      retained: [modelId],
      error: null,
    });
    expect((await service.models()).getModel(A, modelId)).toEqual(model);
    expect(service.resolvedClaudeModel(A, modelId)).toBe(modelId);
    const [stored] = await db.select().from(modelCatalogTable);
    expect(stored?.snapshot.retained[A]?.routes[modelId]).toEqual(exact);
    discover.mockResolvedValueOnce({
      models: [],
      routes: {},
      incomplete: ["synthetic-replacement"],
      incompleteValues: [modelId],
    });
    const replaced = row(await refresh(A), A);
    expect(replaced.catalog).toMatchObject({
      incomplete: ["synthetic-replacement"],
      retained: [modelId],
      error: null,
    });
    const [blocked] = await db.select().from(modelCatalogTable);
    expect(blocked?.snapshot.retained[A]?.routes[modelId]).toEqual({
      ...exact,
      unavailable: true,
    });
  });

  it.each(["signIn", "missingCli"] as const)(
    "preserves the prior catalog on %s without invoking discovery",
    async (error) => {
      const saved = row(await refresh(A), A);
      if (error === "signIn")
        await getContainer().cradle.modelCredentials.delete(A);
      else
        getContainer().register({
          claudeCommand: asValue(`${claude.command}-absent`),
        });
      service = newProviders(getContainer());
      expect(row(await refresh(A), A)).toMatchObject({
        models: saved.models,
        catalog: { ...saved.catalog, error },
      });
      expect(discover).toHaveBeenCalledOnce();
    },
  );

  it.each([false, true])(
    "does not retain or restore another account's catalog when sign-in changes before discovery (reload failure: %s)",
    async (failReload) => {
      const old = cliCatalog(A);
      const alias = old.models[0];
      const route = old.routes["default"];
      if (!alias || !route) throw new Error("Missing fixture route");
      const id = route.resolvedModel;
      discover.mockResolvedValueOnce({
        models: [{ ...alias, id }],
        routes: { [id]: { ...route, value: id } },
        incomplete: [],
      });
      await refresh(A);
      const { database, modelCredentials } = getContainer().cradle;
      await database.insert(modelPoolTable).values({
        id: "ac86d96c-d9f4-4b24-b37c-50602515af65",
        name: "Prior account",
        isDefault: false,
        entries: [
          {
            target: { kind: "connection", connectionId: A },
            modelId: id,
            thinkingLevel: "low",
          },
        ],
      });
      service = newProviders(getContainer());
      expect((await service.models()).getModel(A, id)).toBeDefined();
      discover.mockResolvedValueOnce({
        models: [],
        routes: {},
        incomplete: [],
      });
      const reload = service.reload.bind(service);
      const status = vi
        .spyOn(cliStatus, "claudeCodeStatus")
        .mockImplementationOnce(async () => {
          const replaced = await modelCredentials.replaceExisting(
            A,
            {
              type: "oauth",
              access: "synthetic-new-user",
              refresh: "synthetic-refresh",
              expires: Date.now() + 3_600_000,
            },
            () => true,
            async (tx) => {
              await tx
                .delete(modelCatalogTable)
                .where(eq(modelCatalogTable.connectionId, A));
            },
          );
          expect(replaced).toBe(true);
          await reload();
          return { found: true, version: "9.9.9" };
        });
      const publication = vi.spyOn(service, "reload");
      if (failReload)
        publication.mockRejectedValueOnce(
          new Error("Synthetic reload failure"),
        );
      try {
        const current = row(await refresh(A), A);
        expect(discover.mock.lastCall?.[2]).toBe("synthetic-new-user");
        expect(current.catalog).toMatchObject({
          error: failReload ? "failed" : null,
          retained: [],
        });
        const rows = await database.select().from(modelCatalogTable);
        if (failReload) expect(rows).toEqual([]);
        else
          expect(rows).toMatchObject([
            { snapshot: { models: [], routes: {}, retained: {} } },
          ]);
        for (const instance of [service, newProviders(getContainer())]) {
          expect((await instance.models()).getModel(A, id)).toBeUndefined();
          expect(instance.resolvedClaudeModel(A, id)).toBeUndefined();
        }
      } finally {
        publication.mockRestore();
        status.mockRestore();
      }
    },
  );

  it("discards a completed result if the sign-in changes during discovery", async () => {
    const saved = row(await refresh(A), A);
    discover.mockImplementationOnce(async () => {
      await signIn(A, "synthetic-replacement");
      return { models: [], incomplete: [], routes: {}, version: "10.0.0" };
    });
    const rejected = row(await refresh(A), A);
    expect(rejected.catalog?.error).not.toBeNull();
    expect(rejected).toMatchObject({
      models: saved.models,
      catalog: {
        version: saved.catalog?.version,
        checkedAt: saved.catalog?.checkedAt,
        empty: false,
      },
    });
    const restarted = newProviders(getContainer());
    expect(row(await restarted.list(), A)).toMatchObject({
      models: saved.models,
      catalog: { checkedAt: saved.catalog?.checkedAt },
    });
  });
});
