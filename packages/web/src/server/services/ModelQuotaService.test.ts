import type {
  Api,
  AssistantMessage,
  Model,
  Models,
  OAuthCredential,
} from "@earendil-works/pi-ai";
import { asValue } from "awilix";
import { eq } from "drizzle-orm";
import type { QuotaSnapshot } from "pi-quota";
import { parseCodexHeaders } from "pi-quota/adapters";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { Drizzle } from "@/server/database/database";
import {
  modelCatalogTable,
  modelConnectionTable,
  modelQuotaTable,
} from "@/server/database/models.schema";
import { catalogKey } from "@/server/models/catalogSnapshot";
import { POOL_PROVIDER } from "@/server/models/pools";
import { ModelQuotaService } from "@/server/services/ModelQuotaService";
import { createFakeClaude } from "@/server/testFakeClaude";
import { useTestDependencies } from "@/server/testUtils";

const WORK: ModelConnectionId = "conn-work00000000";
const API: ModelConnectionId = "conn-api000000000";
const CODEX: ModelConnectionId = "conn-codex0000000";
const OPENAI: ModelConnectionId = "conn-openai000000";

const USAGE_NOW = Date.now();
const usageReset = (hours: number) =>
  new Date(USAGE_NOW + hours * 3_600_000).toISOString();

const USAGE = {
  five_hour: { utilization: 62, resets_at: usageReset(2) },
  seven_day: { utilization: 31, resets_at: usageReset(72) },
  seven_day_opus: { utilization: 12, resets_at: usageReset(72) },
};

describe("ModelQuotaService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const database = () => getContainer().resolve("database");
  const claude = createFakeClaude();
  const usage = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(USAGE), {
        headers: { "content-type": "application/json" },
      }),
    ),
  );

  beforeAll(() => {
    getContainer().register({ claudeCommand: asValue(claude.command) });
  });

  beforeEach(async () => {
    await nukeAppState();
    usage.mockClear();
    vi.stubGlobal("fetch", usage);
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: WORK, kind: "anthropic", name: "Work" },
        { id: API, kind: "anthropic-api", name: "API" },
      ]);
    await getContainer()
      .resolve("modelCredentials")
      .put(database(), WORK, {
        type: "oauth",
        access: "sk-ant-oat01-work",
        refresh: "refresh",
        expires: Date.now() + 3_600_000,
      });
    await getContainer().resolve("modelProviders").reload();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const newService = () => new ModelQuotaService(getContainer().cradle);

  it("reads a supported plan without pulling quota or resolving network auth", async () => {
    const service = newService();
    const models = await getContainer().resolve("modelProviders").models();
    const get = vi.spyOn(service.tracker, "get");
    const auth = vi.spyOn(models, "getAuth");

    expect(await service.planQuota(WORK)).toEqual({ snapshot: undefined });
    expect(get).not.toHaveBeenCalled();
    expect(auth).not.toHaveBeenCalled();
    expect(usage).not.toHaveBeenCalled();
  });

  it("prefers a live cached reading without pulling quota", async () => {
    const service = newService();
    const snapshot = cachedSnapshot(WORK);
    const peek = vi.spyOn(service.tracker, "peek").mockReturnValue(snapshot);
    const get = vi.spyOn(service.tracker, "get");

    expect(await service.planQuota(WORK)).toEqual({ snapshot });
    expect(peek).toHaveBeenCalledWith(WORK);
    expect(get).not.toHaveBeenCalled();
    expect(usage).not.toHaveBeenCalled();
  });

  it("reads a persisted plan snapshot on a fresh instance without fetching", async () => {
    const snapshot = cachedSnapshot(WORK);
    await database().insert(modelQuotaTable).values({
      connectionId: WORK,
      entry: { snapshot },
    });

    expect(await newService().planQuota(WORK)).toEqual({ snapshot });
    expect(usage).not.toHaveBeenCalled();
  });

  it("supports only Claude Code and dedicated Codex subscription plans", async () => {
    await addCodex();
    const service = newService();

    expect(await service.planQuota(WORK)).toEqual({ snapshot: undefined });
    expect(await service.planQuota(CODEX)).toEqual({ snapshot: undefined });
    expect(await service.planQuota(OPENAI)).toBeUndefined();
    expect(await service.planQuota(API)).toBeUndefined();
    expect(await service.planQuota("conn-missing00000")).toBeUndefined();
    expect(usage).not.toHaveBeenCalled();
  });

  function cachedSnapshot(account: string): QuotaSnapshot {
    return {
      account,
      provider: account.split(":")[0] ?? account,
      observedAt: Date.now(),
      source: "headers",
      windows: [
        {
          id: "5h",
          kind: "rolling",
          source: "headers",
          observedAt: Date.now(),
          used: 0.42,
          status: "ok",
          resetsAt: Date.now() + 60_000,
        },
      ],
    };
  }

  it("uses the current persisted Codex account generation for cached reads", async () => {
    await addCodex();
    const snapshot = cachedSnapshot(`${CODEX}:current`);
    await database()
      .insert(modelQuotaTable)
      .values({
        connectionId: CODEX,
        entry: { generation: "current", snapshot },
      });
    const service = newService();
    const peek = vi.spyOn(service.tracker, "peek").mockReturnValue(undefined);

    expect(await service.planQuota(CODEX)).toEqual({ snapshot });
    expect(peek).toHaveBeenCalledWith(`${CODEX}:current`);
    expect(usage).not.toHaveBeenCalled();
  });

  it("invalidates a cached Codex reading when the account changes during the read", async () => {
    await addCodex();
    const cachedRead =
      Promise.withResolvers<
        { entry: { generation: string; snapshot: QuotaSnapshot } }[]
      >();
    const where = vi
      .fn()
      .mockResolvedValueOnce([{ generation: "old" }])
      .mockImplementationOnce(() => cachedRead.promise)
      .mockResolvedValueOnce([{ generation: "new" }]);
    const database = {
      select: () => ({ from: () => ({ where }) }),
    } as unknown as Drizzle;
    const { logger, modelProviders } = getContainer().cradle;
    const service = new ModelQuotaService({
      database,
      logger,
      modelProviders,
      metrics: getContainer().cradle.metrics,
    });
    vi.spyOn(service.tracker, "peek").mockReturnValue(undefined);
    const reading = service.planQuota(CODEX);
    await vi.waitFor(() => {
      expect(where).toHaveBeenCalledTimes(2);
    });
    cachedRead.resolve([
      {
        entry: { generation: "old", snapshot: cachedSnapshot(`${CODEX}:old`) },
      },
    ]);

    expect(await reading).toEqual({ snapshot: undefined });
    expect(where).toHaveBeenCalledTimes(3);
    expect(usage).not.toHaveBeenCalled();
  });

  it("does not expose a cached Codex snapshot while signed out", async () => {
    await addCodex(false);
    await database()
      .insert(modelQuotaTable)
      .values({
        connectionId: CODEX,
        entry: { snapshot: cachedSnapshot(CODEX) },
      });

    expect(await newService().planQuota(CODEX)).toEqual({
      snapshot: undefined,
    });
    expect(usage).not.toHaveBeenCalled();
  });

  it("normalizes past Codex resets without changing the cached snapshot", async () => {
    await addCodex();
    const now = Date.now();
    const snapshot = cachedSnapshot(CODEX);
    const window = snapshot.windows[0];
    if (window === undefined) throw new Error("No cached quota window");
    snapshot.windows = [
      {
        ...window,
        observedAt: now - 2000,
        resetsAt: now - 1000,
        status: "exhausted",
      },
      {
        ...window,
        id: "7d",
        observedAt: now,
        resetsAt: now - 1000,
      },
    ];
    const original = structuredClone(snapshot);
    const service = newService();
    vi.spyOn(service.tracker, "peek").mockReturnValue(snapshot);

    const result = await service.planQuota(CODEX);

    expect(result?.snapshot?.windows).toEqual([
      {
        ...snapshot.windows[0],
        used: undefined,
        status: undefined,
        resetsAt: undefined,
      },
      { ...snapshot.windows[1], resetsAt: undefined },
    ]);
    expect(snapshot).toEqual(original);
    expect(usage).not.toHaveBeenCalled();
  });

  it("lists the windows of a Claude subscription and nothing for an API key", async () => {
    const { quotas } = await newService().list();

    expect(quotas.map((quota) => quota.connectionId)).toEqual([WORK]);
    expect(
      quotas[0]?.windows.map((window) => [window.id, window.used]),
    ).toEqual([
      ["5h", 0.62],
      ["7d", 0.31],
      ["7d:opus", 0.12],
    ]);
    const [request] = usage.mock.calls[0] as unknown as [string, RequestInit];
    expect(request).toBe("https://api.anthropic.com/api/oauth/usage");
  });

  it.each([
    { name: "empty", incomplete: [] },
    { name: "incomplete-only", incomplete: ["synthetic-unknown"] },
  ])(
    "keeps polling Claude quota and preserves prior history with an $name catalog",
    async ({ incomplete }) => {
      const observedAt = Date.now() - 240_000;
      let now = observedAt;
      vi.spyOn(Date, "now").mockImplementation(() => now);
      await newService().list();
      await getContainer().cradle.metrics.flush();
      await vi.waitFor(async () => {
        const [row] = await database().select().from(modelQuotaTable);
        expect(row?.entry.snapshot?.observedAt).toBe(observedAt);
      });
      now += 240_000;
      await database()
        .insert(modelCatalogTable)
        .values({
          key: catalogKey({ id: WORK, kind: "anthropic", name: "Work" }),
          connectionId: WORK,
          snapshot: {
            checkedAt: new Date(now).toISOString(),
            version: "1.0.0",
            etag: null,
            models: [],
            routes: {},
            incomplete,
            retained: {},
          },
        });
      const providers = getContainer().cradle.modelProviders;
      await providers.reload();
      expect((await providers.models()).getModels(WORK)).toEqual([]);

      const restarted = newService();
      const { quotas } = await restarted.list();
      expect(usage).toHaveBeenCalledTimes(2);
      expect(quotas.map((quota) => quota.connectionId)).toEqual([WORK]);
      const window = quotas[0]?.windows.find(({ id }) => id === "5h");
      expect(window?.used).toBe(0.62);
    },
  );

  async function addCodex(signedIn = true) {
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: CODEX, kind: "openai-codex", name: "Codex" },
        { id: OPENAI, kind: "openai", name: "ChatGPT" },
      ]);
    const credential = codexCredential("codex-account");
    const store = getContainer().resolve("modelCredentials");
    if (signedIn) await store.put(database(), CODEX, credential);
    await store.put(database(), OPENAI, { ...credential, clientId: "client" });
    await getContainer().resolve("modelProviders").reload();
    return credential.access;
  }

  function codexCredential(accountId: string): OAuthCredential {
    const claim = Buffer.from(
      JSON.stringify({
        "https://api.openai.com/auth": { chatgpt_account_id: accountId },
      }),
    ).toString("base64url");
    return {
      type: "oauth",
      access: `e30.${claim}.signature`,
      refresh: "r",
      expires: Date.now() + 3_600_000,
    };
  }

  const codexWindows = async (service: ModelQuotaService) =>
    (await service.list()).quotas.find(
      ({ connectionId }) => connectionId === CODEX,
    )?.windows;

  it("pulls quota only for the dedicated Codex subscription", async () => {
    const access = await addCodex();
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === "https://api.anthropic.com/api/oauth/usage")
        return usage();
      expect(request.url).toBe("https://chatgpt.com/backend-api/wham/usage");
      expect(request.headers.get("authorization")).toBe(`Bearer ${access}`);
      expect(request.headers.get("chatgpt-account-id")).toBe("codex-account");
      return Response.json({
        email: "sample@example.test",
        user_id: "fixture-user",
        account_id: "fixture-account",
        rate_limit: {
          primary_window: {
            used_percent: 25,
            limit_window_seconds: 18000,
            reset_after_seconds: 600,
          },
          secondary_window: {
            used_percent: 43,
            limit_window_seconds: 604800,
            reset_after_seconds: 1200,
          },
        },
      });
    });
    vi.stubGlobal("fetch", fetch);
    const { quotas } = await newService().list();
    expect(quotas.map(({ connectionId }) => connectionId).sort()).toEqual([
      CODEX,
      WORK,
    ]);
    expect(
      quotas
        .find(({ connectionId }) => connectionId === CODEX)
        ?.windows.map(({ id, used }) => [id, used]),
    ).toEqual([
      ["5h", 0.25],
      ["7d", 0.43],
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.waitFor(async () => {
      const [row] = await database()
        .select({ entry: modelQuotaTable.entry })
        .from(modelQuotaTable)
        .where(eq(modelQuotaTable.connectionId, CODEX));
      expect(row?.entry.snapshot?.windows).toHaveLength(2);
      expect(row?.entry.snapshot).not.toHaveProperty("raw");
    });
  });

  it("does not turn an expired Codex reading into zero when a pull is empty", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await addCodex();
    let reads = 0;
    vi.stubGlobal("fetch", (input: string) => {
      if (input === "https://api.anthropic.com/api/oauth/usage") return usage();
      reads += 1;
      return Promise.resolve(
        Response.json(
          reads === 1
            ? {
                rate_limit: {
                  primary_window: {
                    used_percent: 25,
                    limit_window_seconds: 18000,
                    reset_after_seconds: 10,
                  },
                },
              }
            : {},
        ),
      );
    });
    const service = newService();
    expect(await codexWindows(service)).toMatchObject([
      { id: "5h", used: 0.25 },
    ]);
    now += 61_000;
    expect(await codexWindows(service)).toMatchObject([
      { id: "5h", used: null, resetsAt: null, status: null },
    ]);
    expect(reads).toBe(2);
    const model = (
      await getContainer().resolve("modelProviders").models()
    ).getModels(CODEX)[0];
    const reading = parseCodexHeaders(
      { "x-codex-primary-used-percent": "30" },
      now,
    );
    if (model === undefined || reading === undefined)
      throw new Error("No Codex reading");
    service.tracker.observe(
      { account: CODEX, provider: CODEX, model },
      reading,
    );
    expect(await codexWindows(service)).toMatchObject([
      { id: "5h", used: 0.3, resetsAt: null },
    ]);
  });

  it("serializes account generation reloads", async () => {
    const oldRead =
      Promise.withResolvers<{ id: string; generation: string }[]>();
    const where = vi
      .fn()
      .mockImplementationOnce(() => oldRead.promise)
      .mockResolvedValueOnce([{ id: CODEX, generation: "new" }]);
    const database = {
      select: () => ({ from: () => ({ where }) }),
    } as unknown as Drizzle;
    const { logger, modelProviders } = getContainer().cradle;
    const service = new ModelQuotaService({
      database,
      logger,
      modelProviders,
      metrics: getContainer().cradle.metrics,
    });
    const first = service.reloadAccounts();
    await vi.waitFor(() => {
      expect(where).toHaveBeenCalledOnce();
    });
    const second = service.reloadAccounts();
    await Promise.resolve();
    expect(where).toHaveBeenCalledOnce();
    oldRead.resolve([{ id: CODEX, generation: "old" }]);
    await Promise.all([first, second]);
    expect(where).toHaveBeenCalledTimes(2);
  });

  it("isolates quota across Codex sign-in replacement and ignores an older in-flight pull", async () => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await addCodex();
    const { subscriptionSignIn } = getContainer().cradle;
    const modelQuota = newService();
    const oldPullStarted = Promise.withResolvers<undefined>();
    const releaseOldPull = Promise.withResolvers<undefined>();
    let oldReads = 0;
    vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
      if (input === "https://api.anthropic.com/api/oauth/usage") return usage();
      const account = new Headers(init.headers).get("chatgpt-account-id");
      if (account === "codex-account") {
        oldReads += 1;
        if (oldReads > 1) {
          oldPullStarted.resolve(undefined);
          await releaseOldPull.promise;
        }
        return Response.json({
          rate_limit: {
            primary_window: {
              used_percent: 20,
              limit_window_seconds: 18000,
              reset_after_seconds: 600,
            },
          },
        });
      }
      expect(account).toBe("codex-other-account");
      return Response.json({
        rate_limit: {
          secondary_window: {
            used_percent: 45,
            limit_window_seconds: 604800,
            reset_after_seconds: 600,
          },
        },
      });
    });
    expect(await codexWindows(modelQuota)).toMatchObject([
      { id: "5h", used: 0.2 },
    ]);
    now += 61_000;
    const oldRead = codexWindows(modelQuota);
    await Promise.race([
      oldPullStarted.promise,
      oldRead.then(() => {
        throw new Error("The older quota pull did not start");
      }),
    ]);
    const oauthFor = subscriptionSignIn.oauthFor;
    subscriptionSignIn.oauthFor = (kind) => ({
      ...oauthFor(kind),
      login: () => Promise.resolve(codexCredential("codex-other-account")),
    });
    try {
      const events = [];
      for await (const event of subscriptionSignIn.run(
        "user-1",
        { mode: "replace", id: CODEX },
        undefined,
      ))
        events.push(event);
      expect(events.at(-1)).toEqual({ type: "done", id: CODEX });
      expect(await codexWindows(modelQuota)).toMatchObject([
        { id: "7d", used: 0.45 },
      ]);
    } finally {
      subscriptionSignIn.oauthFor = oauthFor;
      releaseOldPull.resolve(undefined);
    }
    expect(await oldRead).toEqual([]);
    await vi.waitFor(async () => {
      const [row] = await database()
        .select({ entry: modelQuotaTable.entry })
        .from(modelQuotaTable)
        .where(eq(modelQuotaTable.connectionId, CODEX));
      expect(row?.entry.generation).toBeDefined();
      expect(row?.entry.snapshot?.windows).toMatchObject([
        { id: "7d", used: 0.45 },
      ]);
    });
  });

  it("leaves Codex quota unavailable while signed out", async () => {
    await addCodex(false);
    const { quotas } = await newService().list();
    expect(quotas.find(({ connectionId }) => connectionId === CODEX)).toEqual({
      connectionId: CODEX,
      windows: [],
      extraUsage: null,
      observedAt: null,
    });
    expect(usage).toHaveBeenCalledOnce();
  });

  it("observes headers and quota events during a Codex pool turn", async () => {
    await addCodex();
    const { modelPools, modelQuota } = getContainer().cradle;
    const poolId = await modelPools.defaultPoolId();
    (
      await modelPools.update(poolId, {
        name: "Codex",
        entries: [
          {
            target: { kind: "connection", connectionId: CODEX },
            modelId: "gpt-6.2-sol",
            thinkingLevel: "minimal",
          },
        ],
      })
    )._unsafeUnwrap();
    const models = await modelPools.models();
    const model = models.getModel(POOL_PROVIDER, poolId);
    if (model === undefined) throw new Error("No pool model");
    const item = {
      type: "message",
      id: "msg_test",
      role: "assistant",
      content: [{ type: "output_text", text: "OK", annotations: [] }],
    };
    const events = [
      {
        type: "codex.rate_limits",
        rate_limits: {
          secondary: {
            used_percent: 45,
            window_minutes: 10080,
            reset_at: Math.floor(Date.now() / 1000) + 3600,
          },
        },
      },
      { type: "response.output_item.done", output_index: 0, item },
      {
        type: "response.completed",
        response: { id: "resp_test", status: "completed", output: [item] },
      },
    ];
    const answer = await models.completeSimple(
      model,
      {
        messages: [{ role: "user", content: "Hello", timestamp: 1 }],
      },
      {
        transport: "sse",
        maxRetries: 0,
        fetch: () =>
          Promise.resolve(
            new Response(
              events
                .map((event) => `data: ${JSON.stringify(event)}\n\n`)
                .join(""),
              {
                headers: {
                  "content-type": "text/event-stream",
                  "x-codex-primary-used-percent": "20",
                  "x-codex-primary-reset-after-seconds": "600",
                },
              },
            ),
          ),
      },
    );
    expect(answer).toMatchObject({
      provider: CODEX,
      stopReason: "stop",
      content: [{ type: "text", text: "OK" }],
    });
    await vi.waitFor(() => {
      expect(
        modelQuota.tracker
          .peek(CODEX)
          ?.windows.map(({ id, used }) => [id, used]),
      ).toEqual([
        ["5h", 0.2],
        ["7d", 0.45],
      ]);
    });
    expect(modelQuota.tracker.peek(OPENAI)).toBeUndefined();
    expect(usage).not.toHaveBeenCalled();
  });

  it("checks on startup and every five minutes until stopped", async () => {
    const service = newService();
    const models = vi.spyOn(getContainer().cradle.modelProviders, "models");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    try {
      service.start();
      service.start();
      expect(models).toHaveBeenCalledOnce();
      await vi.waitFor(
        () => {
          expect(service.tracker.peek(WORK)?.windows).toHaveLength(3);
        },
        { interval: 0 },
      );
      vi.advanceTimersByTime(299_999);
      expect(models).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(1);
      expect(models).toHaveBeenCalledTimes(2);
      await service.stop();
      vi.advanceTimersByTime(300_000);
      expect(models).toHaveBeenCalledTimes(2);
      expect(usage).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      await service.stop();
    }
  });

  it("skips a recently read account even with an older window but checks other accounts", async () => {
    await addCodex();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now);
    const snapshot = cachedSnapshot(WORK);
    await database()
      .insert(modelQuotaTable)
      .values({
        connectionId: WORK,
        entry: {
          snapshot: {
            ...snapshot,
            observedAt: now - 14 * 60_000,
            windows: snapshot.windows.map((w) => ({
              ...w,
              observedAt: now - 30 * 60_000,
            })),
          },
        },
      });
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      if (input === "https://api.anthropic.com/api/oauth/usage") return usage();
      return new Response(null, {
        status: 429,
        headers: { "retry-after": "1800" },
      });
    });
    vi.stubGlobal("fetch", fetch);
    const record = vi.spyOn(getContainer().cradle.metrics, "recordGauge");
    const service = newService();
    service.start();
    await service.stop();
    expect(fetch).toHaveBeenCalledOnce();
    expect(usage).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    vi.spyOn(Date, "now").mockReturnValue(now + 5 * 60_000);
    service.start();
    await service.stop();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(usage).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledTimes(3);
    expect((await service.planQuota(WORK))?.snapshot?.windows).toHaveLength(3);
  });

  it("abandons a poll if the account changes during authentication", async () => {
    const service = newService();
    const models = await getContainer().cradle.modelProviders.models();
    const auth = await models.getAuth(WORK);
    expect(auth).toBeDefined();
    const get = vi.spyOn(models, "getAuth").mockImplementationOnce(async () => {
      await database().transaction((tx) => service.resetAccount(tx, WORK));
      return auth;
    });
    service.start();
    await service.stop();
    expect(get).toHaveBeenCalledOnce();
    expect(usage).not.toHaveBeenCalled();
    await service.reloadAccounts();
    await service.list();
    expect(usage).toHaveBeenCalledOnce();
  });

  it("does not log provider details when background authentication fails", async () => {
    const service = newService();
    const models = await getContainer().cradle.modelProviders.models();
    vi.spyOn(models, "getAuth").mockRejectedValueOnce(
      new Error("private response body"),
    );
    const warn = vi.spyOn(getContainer().cradle.logger, "warn");
    service.start();
    await service.stop();
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      { connection: WORK },
      "The quota of a model connection could not be read",
    );
    expect(usage).not.toHaveBeenCalled();
  });

  it("shares an idle pull with Settings and keeps the last observation on failure", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const service = newService();
    const record = vi.spyOn(getContainer().cradle.metrics, "recordGauge");
    const pending = Promise.withResolvers<Response>();
    usage.mockReturnValueOnce(pending.promise);
    service.start();
    await vi.waitFor(() => {
      expect(usage).toHaveBeenCalledOnce();
    });
    const get = vi.spyOn(service.tracker, "get");
    const list = service.list();
    await vi.waitFor(() => {
      expect(get).toHaveBeenCalledOnce();
    });
    pending.resolve(Response.json(USAGE));
    await list;
    await service.stop();
    expect(usage).toHaveBeenCalledOnce();
    const before = await service.planQuota(WORK);
    clock.mockReturnValue(Date.now() + 15 * 60_000);
    usage.mockResolvedValueOnce(new Response(null, { status: 503 }));
    service.start();
    await service.stop();
    expect(usage).toHaveBeenCalledTimes(2);
    expect(await service.planQuota(WORK)).toEqual(before);
    expect(record).toHaveBeenCalledTimes(3);
  });

  it("pulls at most once every 3 minutes, also across a restart", async () => {
    const record = vi.spyOn(getContainer().cradle.metrics, "recordGauge");
    const first = newService();
    await first.list();
    await first.list();
    await vi.waitFor(async () => {
      const rows = await database().select().from(modelQuotaTable);
      expect(rows[0]?.entry.snapshot?.windows).toHaveLength(3);
    });

    const restarted = newService();
    const { quotas } = await restarted.list();

    expect(usage).toHaveBeenCalledOnce();
    expect(quotas[0]?.windows).toHaveLength(3);
    expect(record).toHaveBeenCalledTimes(3);
  });

  it("removes the stored quota with its connection", async () => {
    await newService().list();
    await vi.waitFor(async () => {
      expect(await database().select().from(modelQuotaTable)).toHaveLength(1);
    });

    await database()
      .delete(modelConnectionTable)
      .where(eq(modelConnectionTable.id, WORK));

    expect(await database().select().from(modelQuotaTable)).toEqual([]);
  });

  it("updates Claude Code windows from an answer without observing API-key connections", async () => {
    const service = newService();
    const answer = (api: string) =>
      ({
        role: "assistant",
        content: [{ type: "text", text: "OK" }],
        api,
        provider: WORK,
        model: "claude-haiku-5-5",
        stopReason: "stop",
        timestamp: 0,
        diagnostics: [
          {
            type: "claude-code.quota-headers",
            timestamp: 0,
            details: {
              "anthropic-ratelimit-unified-5h-utilization": "0.42",
              "anthropic-ratelimit-unified-5h-reset": String(
                Math.floor(Date.now() / 1000) + 3600,
              ),
            },
          },
        ],
      }) as unknown as AssistantMessage;
    const base = await getContainer().resolve("modelProviders").models();
    const fake = Object.create(base) as Models;
    fake.completeSimple = (model: Model<Api>) =>
      Promise.resolve(answer(model.api));
    const models = service.wrap(fake);
    const claudeModel = models.getModels(WORK)[0];
    if (claudeModel === undefined) throw new Error("No Claude model");

    await models.completeSimple(claudeModel, { messages: [] });
    await models.completeSimple(
      { ...claudeModel, provider: API, api: "anthropic-messages" },
      { messages: [] },
    );

    await vi.waitFor(() => {
      expect(service.tracker.peek(WORK)?.windows[0]?.used).toBe(0.42);
    });
    expect(service.tracker.peek(API)).toBeUndefined();
    const { quotas } = await service.list();
    expect(quotas[0]?.windows.map((window) => window.used)).toEqual([0.42]);
    expect(usage).not.toHaveBeenCalled();
  });
});
