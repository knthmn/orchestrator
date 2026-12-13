import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import type { QuotaSnapshot } from "pi-quota";
import { afterAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  EndpointModel,
  ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import {
  ModelPoolSaveInput,
  type PoolEntry,
} from "@/definitions/modelPool.defn";
import type { Cradle } from "@/server/cradle";
import {
  modelConnectionTable,
  modelConnectionActivityTable,
  modelPoolPickTable,
  modelPoolTable,
} from "@/server/database/models.schema";
import { modelPoolsRouter as router } from "@/server/endpoints/modelPools.router";
import * as poolLottery from "@/server/models/poolLottery";
import { poolModel } from "@/server/models/pools";
import { startFakeEndpoint } from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const WORK: ModelConnectionId = "conn-work00000000";
const LOCAL: ModelConnectionId = "conn-local0000000";
const SPARE: ModelConnectionId = "conn-spare0000000";

const llama: EndpointModel = {
  id: "llama",
  name: "Llama",
  contextWindow: 32_768,
  maxTokens: 4096,
  images: false,
  reasoning: false,
};
const qwen: EndpointModel = { ...llama, id: "qwen", name: "Qwen" };

const sonnet: PoolEntry = {
  target: { kind: "connection", connectionId: WORK },
  modelId: "claude-sonnet-5-5",
  thinkingLevel: "high",
};
const local: PoolEntry = {
  target: { kind: "connection", connectionId: LOCAL },
  modelId: "qwen",
  thinkingLevel: "off",
};
const anyEndpoint: PoolEntry = {
  target: { kind: "supplier", supplier: "endpoint" },
  modelId: "qwen",
  thinkingLevel: "off",
};

describe("modelPools router", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  const context = () => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve({
                    user: { id: "user-1" },
                    session: { id: "session-1" },
                  }),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  const list = () => call(router.list, undefined, context());
  const create = (input: ModelPoolSaveInput) =>
    call(router.create, input, context());
  const update = (id: string, input: ModelPoolSaveInput) =>
    call(router.update, { id, ...input }, context());
  const poolNamed = async (name: string) => {
    const pool = (await list()).pools.find((item) => item.name === name);
    if (pool === undefined) throw new Error(`No pool ${name}`);
    return pool;
  };

  afterAll(async () => {
    await getContainer().cradle.agentSessions.close();
    await getContainer().cradle.durableStorage.close();
  });

  beforeEach(async () => {
    await nukeAppState();
    await getContainer()
      .resolve("database")
      .insert(modelConnectionTable)
      .values([
        { id: WORK, kind: "anthropic", name: "Work" },
        {
          id: LOCAL,
          kind: "endpoint",
          name: "Local",
          baseUrl: "http://127.0.0.1:9/v1",
          models: [llama, qwen],
        },
        {
          id: SPARE,
          kind: "endpoint",
          name: "Spare",
          baseUrl: "http://127.0.0.1:9/v1",
          models: [qwen],
        },
      ]);
    await getContainer().resolve("modelProviders").reload();
    await getContainer().resolve("modelPools").reload();
  });

  it("starts with an empty default pool", async () => {
    await expect(list()).resolves.toEqual({
      pools: [
        {
          id: expect.any(String) as unknown,
          name: "Default",
          isDefault: true,
          entries: [],
          available: false,
          agentCount: 0,
        },
      ],
    });
  });

  it("saves and renames the initial empty default pool", async () => {
    const initial = await poolNamed("Default");

    await update(initial.id, { name: "Default", entries: [] });
    await update(initial.id, { name: "Primary", entries: [] });

    await expect(poolNamed("Primary")).resolves.toMatchObject({
      id: initial.id,
      isDefault: true,
      entries: [],
      available: false,
    });
  });

  it("creates, renames and clears an empty pool", async () => {
    await create({ name: "Empty", entries: [] });
    const empty = await poolNamed("Empty");
    expect(empty).toMatchObject({ entries: [], available: false });

    await update(empty.id, { name: "Renamed", entries: [] });
    await expect(poolNamed("Renamed")).resolves.toMatchObject({
      id: empty.id,
      entries: [],
      available: false,
    });

    await update(empty.id, { name: "Renamed", entries: [local] });
    await update(empty.id, { name: "Renamed", entries: [] });
    await expect(poolNamed("Renamed")).resolves.toMatchObject({
      id: empty.id,
      entries: [],
      available: false,
    });
  });

  it("reports a missing pool for updates, default changes and removal", async () => {
    const id = "00000000-0000-4000-8000-000000000099";
    await expect(
      update(id, { name: "Missing", entries: [local] }),
    ).rejects.toMatchObject({ code: "POOL_NOT_FOUND" });
    await expect(
      call(router.makeDefault, { id }, context()),
    ).rejects.toMatchObject({ code: "POOL_NOT_FOUND" });
    await expect(call(router.remove, { id }, context())).rejects.toMatchObject({
      code: "POOL_NOT_FOUND",
    });
  });

  it("keeps the entries of a pool", async () => {
    await create({ name: "Strong", entries: [local, sonnet, anyEndpoint] });
    await getContainer().resolve("modelPools").reload();

    await expect(poolNamed("Strong")).resolves.toMatchObject({
      isDefault: false,
      entries: [local, sonnet, anyEndpoint],
      available: true,
    });
  });

  it("renames a pool and keeps its agents on it", async () => {
    await create({ name: "Strong", entries: [local] });
    const pool = await poolNamed("Strong");
    const agent = (
      await getContainer()
        .resolve("agents")
        .create({ name: "Dev", role: "", instructions: "", poolId: pool.id })
    )._unsafeUnwrap();

    await update(pool.id, { name: "Stronger", entries: [sonnet] });

    const after = (
      await getContainer().resolve("agents").get(agent.id)
    )._unsafeUnwrap();
    expect(after.poolId).toBe(pool.id);
    await expect(poolNamed("Stronger")).resolves.toMatchObject({
      agentCount: 1,
      entries: [sonnet],
    });
  });

  it("looks up Unicode names using database case folding", async () => {
    await create({ name: "İ", entries: [] });
    await create({ name: "Équipe", entries: [] });
    const pools = getContainer().resolve("modelPools");
    const dotted = await poolNamed("İ");
    const accented = await poolNamed("Équipe");

    await expect(pools.findByName("İ")).resolves.toMatchObject({
      id: dotted.id,
    });
    await expect(pools.findByName(" ÉQUIPE ")).resolves.toMatchObject({
      id: accented.id,
    });
  });

  it("refuses a name that another pool has, ignoring case", async () => {
    await create({ name: "Strong", entries: [local] });

    await expect(
      create({ name: "strong", entries: [sonnet] }),
    ).rejects.toMatchObject({ code: "NAME_TAKEN" });
  });

  it("refuses an unknown model and an unsupported thinking level", async () => {
    await expect(
      create({ name: "A", entries: [{ ...local, modelId: "missing" }] }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      create({
        name: "B",
        entries: [
          {
            ...local,
            target: { kind: "connection", connectionId: "conn-gone00000000" },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      create({
        name: "C",
        entries: [
          {
            ...anyEndpoint,
            target: { kind: "supplier", supplier: "openai" },
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      create({ name: "D", entries: [{ ...local, thinkingLevel: "high" }] }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_THINKING_LEVEL" });
  });

  it("allows existing retained selections but not additional direct or supplier selections", async () => {
    await create({ name: "Existing", entries: [local] });
    const pool = await poolNamed("Existing");
    const retained = vi
      .spyOn(getContainer().resolve("modelProviders"), "isRetained")
      .mockImplementation(
        (id, model) => id === LOCAL && model === local.modelId,
      );
    try {
      await update(pool.id, { name: "Renamed", entries: [sonnet, local] });
      await expect(
        create({ name: "New", entries: [local] }),
      ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
      await expect(
        update(pool.id, { name: "Renamed", entries: [local, local] }),
      ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
      await expect(
        update(pool.id, { name: "Renamed", entries: [anyEndpoint] }),
      ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
      await update(pool.id, { name: "Cleared", entries: [] });
      await expect(
        update(pool.id, { name: "Renamed", entries: [local] }),
      ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    } finally {
      retained.mockRestore();
    }
  });

  it("accepts empty pools and rejects too many entries or invalid names", () => {
    expect(
      ModelPoolSaveInput.safeParse({ name: "A", entries: [] }).success,
    ).toBe(true);
    expect(
      ModelPoolSaveInput.safeParse({ name: "A".repeat(41), entries: [] })
        .success,
    ).toBe(false);
    expect(
      ModelPoolSaveInput.safeParse({
        name: "A",
        entries: Array.from({ length: 11 }, () => local),
      }).success,
    ).toBe(false);
    expect(
      ModelPoolSaveInput.safeParse({ name: " ", entries: [local] }).success,
    ).toBe(false);
  });

  it("makes another pool the default", async () => {
    await create({ name: "Strong", entries: [local] });
    const strong = await poolNamed("Strong");

    await call(router.makeDefault, { id: strong.id }, context());

    await expect(list()).resolves.toMatchObject({
      pools: [
        { name: "Default", isDefault: false },
        { name: "Strong", isDefault: true },
      ],
    });
  });

  it("refuses to delete the default pool or a pool that agents use", async () => {
    const fallback = await poolNamed("Default");
    await create({ name: "Strong", entries: [local] });
    const strong = await poolNamed("Strong");
    await getContainer()
      .resolve("agents")
      .create({ name: "Dev", role: "", instructions: "", poolId: strong.id });

    await expect(
      call(router.remove, { id: fallback.id }, context()),
    ).rejects.toMatchObject({ code: "POOL_IS_DEFAULT" });
    await expect(
      call(router.remove, { id: strong.id }, context()),
    ).rejects.toMatchObject({ code: "POOL_IN_USE", data: { agents: 1 } });

    await create({ name: "Spare", entries: [local] });
    const spare = await poolNamed("Spare");
    await call(router.remove, { id: spare.id }, context());
    expect((await list()).pools.map((pool) => pool.name)).toEqual([
      "Default",
      "Strong",
    ]);
  });

  it("drops the entries of a removed connection and keeps supplier entries working", async () => {
    await create({ name: "Strong", entries: [local, anyEndpoint, sonnet] });
    const pool = await poolNamed("Strong");

    await getContainer().resolve("modelProviders").remove(LOCAL);

    await expect(poolNamed("Strong")).resolves.toMatchObject({
      entries: [anyEndpoint, sonnet],
    });
    const models = await getContainer().resolve("modelPools").models();
    const { provider, modelId } = poolModel(pool.id);
    expect(models.getModel(provider, modelId)).toMatchObject({
      api: "openai-completions",
      provider: "pool",
      id: pool.id,
    });
  });

  it("does not let a stale prune overwrite a concurrent pool edit", async () => {
    await create({ name: "Changing", entries: [local, anyEndpoint] });
    const pool = await poolNamed("Changing");
    const database = getContainer().resolve("database");
    await database
      .delete(modelConnectionTable)
      .where(eq(modelConnectionTable.id, LOCAL));

    const pruning = Promise.withResolvers<undefined>();
    const edited = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const client = database.$client as unknown as {
      query: (...args: unknown[]) => Promise<unknown>;
    };
    const query = client.query.bind(client);
    let held = false;
    const intercept = vi
      .spyOn(client, "query")
      .mockImplementation((...args) => {
        const config = args[0];
        const text =
          typeof config === "string"
            ? config
            : config !== null &&
                typeof config === "object" &&
                "text" in config &&
                typeof config.text === "string"
              ? config.text
              : "";
        const run = () => query(...args);
        if (!held && text.startsWith('update "model_pool" set "entries"')) {
          held = true;
          pruning.resolve(undefined);
          return release.promise.then(run);
        }
        const result = run();
        if (text.startsWith('update "model_pool" set "name"')) {
          void result.then(() => {
            edited.resolve(undefined);
          }, edited.reject);
        }
        return result;
      });
    const reload = getContainer().resolve("modelPools").reload();
    let saving: ReturnType<typeof update> | undefined;
    try {
      await pruning.promise;
      saving = update(pool.id, { name: "Replacement", entries: [sonnet] });
      await edited.promise;
      release.resolve(undefined);
      await Promise.all([reload, saving]);
    } finally {
      release.resolve(undefined);
      await Promise.allSettled([reload, saving]);
      intercept.mockRestore();
    }

    const [stored] = await database
      .select()
      .from(modelPoolTable)
      .where(eq(modelPoolTable.id, pool.id));
    expect(stored).toMatchObject({ name: "Replacement", entries: [sonnet] });
    await expect(poolNamed("Replacement")).resolves.toMatchObject({
      entries: [sonnet],
      available: true,
    });
  });

  it("keeps a pool with no entries left and marks it unavailable", async () => {
    await create({ name: "Local only", entries: [local] });

    await getContainer().resolve("modelProviders").remove(LOCAL);

    await expect(poolNamed("Local only")).resolves.toMatchObject({
      entries: [],
      available: false,
    });
  });

  it("applies a change to the next request on the same models", async () => {
    await create({ name: "Strong", entries: [sonnet] });
    const pool = await poolNamed("Strong");
    const models = await getContainer().resolve("modelPools").models();
    const { provider, modelId } = poolModel(pool.id);
    expect(models.getModel(provider, modelId)).toMatchObject({
      api: "claude-code-stream-json",
    });

    await update(pool.id, { name: "Strong", entries: [local] });

    expect(models.getModel(provider, modelId)).toMatchObject({
      api: "openai-completions",
    });
  });

  it("uses cached near-limit penalties only for a new pick", async () => {
    const one = await startFakeEndpoint({ answer: () => "one" });
    const two = await startFakeEndpoint({ answer: () => "two" });
    const { modelProviders, modelPools, modelQuota } = getContainer().cradle;
    const planQuota = vi.spyOn(modelQuota, "planQuota");
    try {
      const ids: ModelConnectionId[] = [];
      for (const [name, endpoint] of [
        ["First plan", one],
        ["Second plan", two],
      ] as const) {
        const saved = (
          await modelProviders.saveEndpoint({
            name,
            baseUrl: endpoint.baseUrl,
            models: [qwen],
          })
        )._unsafeUnwrap();
        const id = saved.connections.find(
          (connection) => connection.name === name,
        )?.id;
        if (id === undefined) throw new Error("Connection missing");
        ids.push(id);
      }
      const [firstId, secondId] = ids;
      if (firstId === undefined || secondId === undefined)
        throw new Error("Connections missing");
      const now = Date.now();
      const durationMs = 7 * 24 * 3_600_000;
      const snapshot = (id: string, used: number): QuotaSnapshot => ({
        account: id,
        provider: id,
        observedAt: now,
        source: "headers",
        windows: [
          {
            id: "weekly",
            observedAt: now,
            source: "headers",
            kind: "rolling",
            durationMs,
            resetsAt: now + durationMs / 2,
            used,
          },
        ],
      });
      const readings = new Map([
        [firstId, { snapshot: snapshot(firstId, 0.95) }],
        [secondId, { snapshot: snapshot(secondId, 0.2) }],
      ]);
      planQuota.mockImplementation((id) => Promise.resolve(readings.get(id)));
      await create({
        name: "Cached plans",
        entries: ids.map((connectionId) => ({
          target: { kind: "connection", connectionId },
          modelId: "qwen",
          thinkingLevel: "off",
        })),
      });
      const pool = await poolNamed("Cached plans");
      const models = await modelPools.models();
      const ref = poolModel(pool.id);
      const ask = async (sessionId: string) => {
        const model = models.getModel(ref.provider, ref.modelId);
        if (model === undefined) throw new Error("Model missing");
        return models.completeSimple(
          model,
          { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
          { sessionId },
        );
      };

      expect(await ask("utilization-sticky")).toMatchObject({
        provider: secondId,
        stopReason: "stop",
      });
      expect(planQuota).toHaveBeenCalledTimes(2);
      readings.set(firstId, { snapshot: snapshot(firstId, 0.1) });
      readings.set(secondId, { snapshot: snapshot(secondId, 0.9) });
      expect(await ask("utilization-sticky")).toMatchObject({
        provider: secondId,
        stopReason: "stop",
      });
      expect(planQuota).toHaveBeenCalledTimes(2);
      expect(await ask("utilization-new")).toMatchObject({
        provider: firstId,
        stopReason: "stop",
      });
      expect(planQuota).toHaveBeenCalledTimes(4);
    } finally {
      planQuota.mockRestore();
      await one.close();
      await two.close();
    }
  });

  it("keeps a session's pick in the database across requests and moves", async () => {
    const one = await startFakeEndpoint({ answer: () => "one" });
    const two = await startFakeEndpoint({ answer: () => "two" });
    try {
      const providers = getContainer().resolve("modelProviders");
      for (const [name, endpoint] of [
        ["One", one],
        ["Two", two],
      ] as const) {
        (
          await providers.saveEndpoint({
            name,
            baseUrl: endpoint.baseUrl,
            models: [qwen],
          })
        )._unsafeUnwrap();
      }
      await create({ name: "Spread", entries: [anyEndpoint] });
      await create({ name: "Other", entries: [local] });
      const spread = await poolNamed("Spread");
      const other = await poolNamed("Other");
      const models = await getContainer().resolve("modelPools").models();
      const ask = async (poolId: string) => {
        const { provider, modelId } = poolModel(poolId);
        const model = models.getModel(provider, modelId);
        if (model === undefined) throw new Error("model missing");
        return models.completeSimple(
          model,
          { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
          { sessionId: "session-1" },
        );
      };
      const database = getContainer().resolve("database");
      const stored = async () =>
        (
          await database
            .select()
            .from(modelPoolPickTable)
            .where(eq(modelPoolPickTable.sessionKey, "session-1"))
        )[0];

      const first = await ask(spread.id);
      const picked = await stored();
      expect(picked?.poolId).toBe(spread.id);
      for (let turn = 0; turn < 5; turn++) {
        const next = await ask(spread.id);
        expect(next.provider).toBe(first.provider);
      }

      await ask(other.id);
      expect(await stored()).toMatchObject({
        poolId: other.id,
        connectionId: LOCAL,
      });

      await getContainer().resolve("modelProviders").remove(LOCAL);
      expect(await stored()).toBeUndefined();
    } finally {
      await one.close();
      await two.close();
    }
  });

  it("counts distinct recent requesters across root sessions and refreshes capacity for new choices", async () => {
    const endpoints = await Promise.all(
      ["busy", "calm", "key"].map((name) =>
        startFakeEndpoint({ answer: () => name }),
      ),
    );
    const { modelProviders, modelPools, modelQuota, database } =
      getContainer().cradle;
    const choose = vi.spyOn(poolLottery, "chooseByLottery");
    const planQuota = vi.spyOn(modelQuota, "planQuota");
    const releases: (() => void)[] = [];
    try {
      const ids = new Map<string, ModelConnectionId>();
      for (const [index, name] of ["Busy", "Calm", "Key"].entries()) {
        const endpoint = endpoints[index];
        if (endpoint === undefined) throw new Error("Endpoint missing");
        const saved = (
          await modelProviders.saveEndpoint({
            name,
            baseUrl: endpoint.baseUrl,
            models: [qwen],
          })
        )._unsafeUnwrap();
        const id = saved.connections.find(
          (connection) => connection.name === name,
        )?.id;
        if (id === undefined) throw new Error("Connection missing");
        ids.set(name, id);
      }
      const busy = ids.get("Busy");
      const calm = ids.get("Calm");
      if (busy === undefined || calm === undefined)
        throw new Error("Connections missing");
      const weekly = (used: number): { snapshot: QuotaSnapshot } => ({
        snapshot: {
          account: "generic-account",
          provider: "generic-provider",
          observedAt: Date.now(),
          source: "headers",
          windows: [
            {
              id: "weekly",
              observedAt: Date.now(),
              source: "headers",
              kind: "rolling",
              durationMs: 7 * 86_400_000,
              resetsAt: Date.now() + 3.5 * 86_400_000,
              used,
            },
          ],
        },
      });
      planQuota.mockImplementation((id) =>
        Promise.resolve(
          id === busy ? weekly(0.95) : id === calm ? weekly(0.1) : undefined,
        ),
      );
      await create({
        name: "Activity",
        entries: [...ids.values()].map((connectionId) => ({
          target: { kind: "connection", connectionId },
          modelId: "qwen",
          thinkingLevel: "off",
        })),
      });
      const pool = await poolNamed("Activity");
      const models = await modelPools.models();
      const ref = poolModel(pool.id);
      const model = models.getModel(ref.provider, ref.modelId);
      if (model === undefined) throw new Error("Model missing");
      const ask = (sessionId: string) =>
        models.completeSimple(
          model,
          { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
          { sessionId },
        );
      releases.push(
        modelPools.bindActivityOwner("a", "shared-root"),
        modelPools.bindActivityOwner("b", "shared-root"),
      );
      const staleRelease = modelPools.bindActivityOwner("c", "old-root");
      releases.push(modelPools.bindActivityOwner("c", "new-root"));
      staleRelease();
      for (const key of ["first", "a", "b", "c", "d", "e"]) {
        expect(await ask(key)).toMatchObject({
          provider: calm,
          stopReason: "stop",
        });
      }
      const future = new Date(Date.now() + 60_000);
      await database
        .update(modelConnectionActivityTable)
        .set({ lastRequestedAt: future })
        .where(
          eq(modelConnectionActivityTable.sessionKey, "conversation:first"),
        );
      planQuota.mockImplementation((id) =>
        Promise.resolve(
          id === busy ? weekly(0.1) : id === calm ? weekly(0.9) : undefined,
        ),
      );
      expect(await ask("first")).toMatchObject({
        provider: calm,
        stopReason: "stop",
      });
      const rows = await database.select().from(modelConnectionActivityTable);
      expect(rows).toHaveLength(5);
      expect(
        rows.filter((row) => row.sessionKey === "agent:shared-root"),
      ).toHaveLength(1);
      expect(
        rows.filter((row) => row.sessionKey === "agent:new-root"),
      ).toHaveLength(1);
      expect(rows.some((row) => row.sessionKey === "agent:old-root")).toBe(
        false,
      );
      expect(
        rows
          .find((row) => row.sessionKey === "conversation:first")
          ?.lastRequestedAt.getTime(),
      ).toBe(future.getTime());
      expect(await ask("second")).toMatchObject({
        provider: busy,
        stopReason: "stop",
      });
      expect(
        choose.mock.calls.at(-1)?.[1].get(calm)?.recentRequesterCount,
      ).toBe(5);
      await database
        .update(modelConnectionActivityTable)
        .set({ lastRequestedAt: new Date(Date.now() - 3_600_001) })
        .where(eq(modelConnectionActivityTable.connectionId, calm));
      await database
        .update(modelConnectionTable)
        .set({ capacityWeight: 2.5 })
        .where(eq(modelConnectionTable.id, calm));
      planQuota.mockImplementation(() => Promise.resolve(undefined));
      expect(await ask("third")).toMatchObject({ stopReason: "stop" });
      expect(choose.mock.calls.at(-1)?.[1].get(calm)).toMatchObject({
        recentRequesterCount: 0,
        weight: 2.5,
      });
      await modelProviders.remove(calm);
      expect(
        (await database.select().from(modelConnectionActivityTable)).filter(
          (row) => row.connectionId === calm,
        ),
      ).toEqual([]);
    } finally {
      for (const release of releases) release();
      choose.mockRestore();
      planQuota.mockRestore();
      await Promise.all(endpoints.map((endpoint) => endpoint.close()));
    }
  });
});
