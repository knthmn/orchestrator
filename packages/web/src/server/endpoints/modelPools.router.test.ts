import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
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
  modelConnectionActivityTable,
  modelConnectionTable,
  modelPoolPickTable,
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

  it("rejects an empty or too long pool", () => {
    expect(
      ModelPoolSaveInput.safeParse({ name: "A", entries: [] }).success,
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

  it("avoids near-limit plans for new picks and keeps existing picks", async () => {
    const endpoints = await Promise.all(
      ["busy", "calm", "key"].map((name) =>
        startFakeEndpoint({ answer: () => name }),
      ),
    );
    try {
      const providers = getContainer().resolve("modelProviders");
      const choose = vi.spyOn(poolLottery, "chooseByLottery");
      const ids: Record<string, string> = {};
      for (const [index, name] of ["Busy", "Calm", "Key"].entries()) {
        const endpoint = endpoints[index];
        if (endpoint === undefined) throw new Error("endpoint missing");
        const saved = (
          await providers.saveEndpoint({
            name,
            baseUrl: endpoint.baseUrl,
            models: [qwen],
          })
        )._unsafeUnwrap();
        ids[name] =
          saved.connections.find((item) => item.name === name)?.id ?? "";
      }
      const now = Date.now();
      const weekly = (used: number) => ({
        snapshot: {
          account: "",
          provider: "",
          observedAt: now,
          source: "headers" as const,
          windows: [
            {
              id: "7d",
              observedAt: now,
              source: "headers" as const,
              kind: "rolling" as const,
              durationMs: 7 * 86_400_000,
              used,
              resetsAt: now + 3.5 * 86_400_000,
            },
          ],
        },
      });
      const quota = getContainer().resolve("modelQuota");
      const planQuota = vi
        .spyOn(quota, "planQuota")
        .mockImplementation((id) =>
          Promise.resolve(
            id === ids["Busy"]
              ? weekly(0.95)
              : id === ids["Calm"]
                ? weekly(0.1)
                : undefined,
          ),
        );
      await create({ name: "Spread", entries: [anyEndpoint] });
      const spread = await poolNamed("Spread");
      const models = await getContainer().resolve("modelPools").models();
      const { provider, modelId } = poolModel(spread.id);
      const model = models.getModel(provider, modelId);
      if (model === undefined) throw new Error("model missing");
      const ask = (sessionId: string) =>
        models.completeSimple(
          model,
          { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
          { sessionId },
        );
      const database = getContainer().resolve("database");
      const pickOf = async (sessionKey: string) =>
        (
          await database
            .select()
            .from(modelPoolPickTable)
            .where(eq(modelPoolPickTable.sessionKey, sessionKey))
        )[0]?.connectionId;

      const pools = getContainer().resolve("modelPools");
      const unbindA = pools.bindActivityOwner("a", "agent-shared");
      const unbindB = pools.bindActivityOwner("b", "agent-shared");
      for (const session of ["first", "a", "b", "c", "d", "e"]) {
        await ask(session);
        expect(await pickOf(session)).toBe(ids["Calm"]);
      }

      unbindA();
      unbindB();
      planQuota.mockImplementation((id) =>
        Promise.resolve(
          id === ids["Busy"]
            ? weekly(0.1)
            : id === ids["Calm"]
              ? weekly(0.9)
              : undefined,
        ),
      );
      await ask("first");
      expect(await pickOf("first")).toBe(ids["Calm"]);
      const activity = await database
        .select()
        .from(modelConnectionActivityTable);
      expect(
        activity.filter((row) => row.sessionKey === "conversation:first"),
      ).toHaveLength(1);
      expect(
        activity.filter((row) => row.connectionId === ids["Calm"]),
      ).toHaveLength(5);
      expect(
        activity.filter((row) => row.sessionKey === "agent:agent-shared"),
      ).toHaveLength(1);
      await ask("second");
      expect(await pickOf("second")).toBe(ids["Busy"]);
      const secondFacts = choose.mock.calls.at(-1)?.[1];
      const calmId = ids["Calm"] as ModelConnectionId;
      expect(secondFacts?.get(calmId)?.activeCount).toBe(5);
      await database
        .update(modelConnectionActivityTable)
        .set({
          lastRequestedAt: new Date(Date.now() - 3_600_001),
        })
        .where(eq(modelConnectionActivityTable.connectionId, calmId));
      await database
        .update(modelConnectionTable)
        .set({ capacityWeight: 2.5 })
        .where(eq(modelConnectionTable.id, calmId));

      planQuota.mockImplementation(() => Promise.resolve(undefined));
      await ask("third");
      expect(await pickOf("third")).toBeDefined();
      const thirdFacts = choose.mock.calls.at(-1)?.[1];
      expect(thirdFacts?.get(calmId)).toMatchObject({
        activeCount: 0,
        weight: 2.5,
      });
    } finally {
      vi.restoreAllMocks();
      await Promise.all(endpoints.map((endpoint) => endpoint.close()));
    }
  });
});
