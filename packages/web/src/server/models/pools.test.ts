import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import {
  createRegistry,
  Harness,
  MemoryStorage,
} from "@earendil-works/pi-durable";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import type { PoolEntry } from "@/definitions/modelPool.defn";
import {
  POOL_PROVIDER,
  type PoolConnection,
  poolCandidates,
  poolModel,
  type PoolPick,
  withPools,
} from "@/server/models/pools";

const WORK = "conn-work00000000";
const HOME = "conn-home00000000";
const SPARE = "conn-spare0000000";
const STRONG = "00000000-0000-4000-8000-000000000001";
const FAST = "00000000-0000-4000-8000-000000000002";

type Pools = Record<string, readonly PoolEntry[]>;

function setup(
  initial: Pools,
  connections: PoolConnection[] = [
    { id: WORK, kind: "anthropic" },
    { id: HOME, kind: "endpoint" },
  ],
  activity?: () => Promise<void>,
) {
  let pools = initial;
  const picks = new Map<string, PoolPick>();
  let nextChoice = 0;
  const chooseCalls: number[] = [];
  const requests: { connectionId: string; sessionKey: string }[] = [];
  const work = fauxProvider({
    provider: WORK,
    models: [
      { id: "big", reasoning: true, contextWindow: 200_000, maxTokens: 16_384 },
    ],
  });
  const home = fauxProvider({
    provider: HOME,
    models: [
      { id: "small", contextWindow: 32_000, maxTokens: 4096 },
      { id: "narrow", contextWindow: 32_000, maxTokens: 16_384 },
    ],
  });
  const spare = fauxProvider({
    provider: SPARE,
    models: [{ id: "big", reasoning: true, contextWindow: 100_000 }],
  });
  const raw = createModels();
  raw.setProvider(work.provider);
  raw.setProvider(home.provider);
  raw.setProvider(spare.provider);
  const names: Record<string, string> = { [STRONG]: "Strong", [FAST]: "Fast" };
  const models = withPools(
    raw,
    () => ({
      connections,
      pools: new Map(
        Object.entries(pools).map(([id, entries]) => [
          id,
          { name: names[id] ?? id, entries },
        ]),
      ),
    }),
    {
      get: (key) => Promise.resolve(picks.get(key)),
      set: (key, pick) => {
        picks.set(key, pick);
        return Promise.resolve();
      },
    },
    (candidates) => {
      chooseCalls.push(candidates.length);
      const chosen =
        candidates[Math.min(nextChoice, candidates.length - 1)] ??
        candidates[0];
      if (chosen === undefined) throw new Error("No candidate");
      return Promise.resolve(chosen);
    },
    (candidate, sessionKey) => {
      requests.push({ connectionId: candidate.connectionId, sessionKey });
      return activity?.() ?? Promise.resolve();
    },
  );
  const ask = (
    poolId: string,
    reasoning?: "low",
    sessionId?: string,
    signal?: AbortSignal,
  ) => {
    const { provider, modelId } = poolModel(poolId);
    const model = models.getModel(provider, modelId) ?? {
      ...work.getModel(),
      provider,
      id: modelId,
    };
    return models.completeSimple(
      model,
      { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
      {
        ...(reasoning === undefined ? {} : { reasoning }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(signal === undefined ? {} : { signal }),
      },
    );
  };
  return {
    work,
    home,
    spare,
    raw,
    models,
    ask,
    picks,
    chooseCalls,
    requests,
    setChoice: (value: number) => {
      nextChoice = value;
    },
    setPools: (next: Pools) => {
      pools = next;
    },
  };
}

async function conversation(models: ReturnType<typeof withPools>) {
  const harness = await Harness.open(
    new MemoryStorage(),
    {
      registry: createRegistry(),
      models,
      settings: {
        compaction: { backgroundTokens: 0, keepRecentTokens: 3 },
        retry: { baseDelayMs: 1 },
      },
    },
    context,
  );
  onTestFinished(() => harness.close(context));
  const root = await harness.root(context, {
    agent: { model: poolModel(STRONG) },
  });
  const ask = async (content: string) => {
    const input = await root.submit({ type: "input", content }, context);
    return input.wait(context);
  };
  return { root, ask };
}

function replies(
  text: string,
  seen: (string | undefined)[],
): FauxResponseFactory {
  return (_context, options) => {
    seen.push(options?.reasoning);
    return fauxAssistantMessage(text);
  };
}

const big: PoolEntry = {
  target: { kind: "connection", connectionId: WORK },
  modelId: "big",
  thinkingLevel: "high",
};
const small: PoolEntry = {
  target: { kind: "connection", connectionId: HOME },
  modelId: "small",
  thinkingLevel: "off",
};

describe("withPools", () => {
  it("records each issued pooled request, including sticky requests, but not metadata or cancelled requests", async () => {
    const f = setup({ [STRONG]: [big] });
    const ref = poolModel(STRONG);
    f.models.getModel(ref.provider, ref.modelId);
    f.models.getModels();
    expect(f.requests).toEqual([]);
    await f.ask(STRONG, undefined, "root");
    await f.ask(STRONG, undefined, "root");
    expect(f.requests).toEqual([
      { connectionId: WORK, sessionKey: "root" },
      { connectionId: WORK, sessionKey: "root" },
    ]);
    await f.ask(STRONG);
    await f.ask(STRONG, undefined, "cancelled", AbortSignal.abort());
    expect(f.requests).toHaveLength(2);
    const empty = setup({ [STRONG]: [] });
    await empty.ask(STRONG, undefined, "unavailable");
    expect(empty.requests).toEqual([]);
  });

  it("dispatches before awaiting activity so cancellation during a write follows the request boundary", async () => {
    const started = Promise.withResolvers<undefined>();
    const pending = Promise.withResolvers<undefined>();
    const f = setup({ [STRONG]: [big] }, undefined, () => {
      started.resolve(undefined);
      return pending.promise;
    });
    const dispatch = vi.spyOn(f.raw, "streamSimple");
    const controller = new AbortController();
    const completion = f.ask(STRONG, undefined, "in-flight", controller.signal);
    await started.promise;
    expect(dispatch).toHaveBeenCalledOnce();
    controller.abort();
    pending.resolve(undefined);
    await completion;
    expect(f.requests).toEqual([
      { connectionId: WORK, sessionKey: "in-flight" },
    ]);
    dispatch.mockRestore();
  });

  it("keeps dedicated Codex connections distinct from OpenAI suppliers", () => {
    const connections: PoolConnection[] = [
      { id: WORK, kind: "openai" },
      { id: HOME, kind: "openai-codex" },
      { id: SPARE, kind: "endpoint" },
    ];
    expect(
      poolCandidates(connections, {
        ...big,
        target: { kind: "supplier", supplier: "openai" },
      }),
    ).toEqual([WORK]);
    expect(
      poolCandidates(connections, {
        ...big,
        target: { kind: "supplier", supplier: "openaiCodex" },
      }),
    ).toEqual([HOME]);
  });

  it("ignores an unsupported overlap instead of hiding a usable pair", async () => {
    const { home, ask, chooseCalls } = setup({
      [FAST]: [small, { ...small, thinkingLevel: "high" }],
    });
    home.setResponses([fauxAssistantMessage("usable")]);

    await expect(ask(FAST)).resolves.toMatchObject({ provider: HOME });
    expect(chooseCalls).toEqual([1]);
  });

  it("describes a pool with the metadata of its model", () => {
    const { models } = setup({ [STRONG]: [big], [FAST]: [] });

    expect(models.getModel(POOL_PROVIDER, STRONG)).toMatchObject({
      provider: POOL_PROVIDER,
      id: STRONG,
      contextWindow: 200_000,
      reasoning: true,
    });
    expect(models.getModel(POOL_PROVIDER, FAST)).toBeUndefined();
    expect(models.getModel(POOL_PROVIDER, "huge")).toBeUndefined();
  });

  it("answers with the entry's model and thinking level", async () => {
    const { work, home, ask } = setup({ [STRONG]: [big], [FAST]: [small] });
    const seenWork: (string | undefined)[] = [];
    const seenHome: (string | undefined)[] = [];
    work.setResponses([replies("from work", seenWork)]);
    home.setResponses([replies("from home", seenHome)]);

    const strong = await ask(STRONG, "low");
    const smallAnswer = await ask(FAST, "low");

    expect(strong).toMatchObject({
      provider: WORK,
      model: "big",
      content: [{ type: "text", text: "from work" }],
    });
    expect(smallAnswer).toMatchObject({ provider: HOME, model: "small" });
    expect(seenWork).toEqual(["high"]);
    expect(seenHome).toEqual([undefined]);
  });

  it("fails a request on a pool without a usable model", async () => {
    const { ask } = setup({
      [STRONG]: [
        { ...big, target: { kind: "connection", connectionId: SPARE } },
        { ...small, thinkingLevel: "high" },
      ],
      [FAST]: [],
    });

    await expect(ask(STRONG)).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "The Strong pool has no available model.",
    });
    await expect(ask(FAST)).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "The Fast pool has no available model.",
    });
    await expect(ask("gone")).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "The model pool no longer exists.",
    });
  });

  it("picks among the distinct connection and model pairs of all entries", async () => {
    const anyAnthropic: PoolEntry = {
      target: { kind: "supplier", supplier: "anthropic" },
      modelId: "big",
      thinkingLevel: "high",
    };
    const { spare, ask, chooseCalls, setChoice } = setup(
      { [STRONG]: [anyAnthropic, big, { ...small, thinkingLevel: "high" }] },
      [
        { id: WORK, kind: "anthropic" },
        { id: HOME, kind: "endpoint" },
        { id: SPARE, kind: "anthropic-api" },
      ],
    );
    spare.setResponses([fauxAssistantMessage("from spare")]);
    setChoice(1);

    await expect(ask(STRONG)).resolves.toMatchObject({ provider: SPARE });
    expect(chooseCalls).toEqual([2]);
  });

  it("uses the highest thinking level of a pair and the smallest limits", async () => {
    const seen: (string | undefined)[] = [];
    const { work, models, ask } = setup({
      [STRONG]: [
        { ...big, thinkingLevel: "low" },
        { ...big, thinkingLevel: "high" },
        { ...small },
      ],
    });
    work.setResponses([replies("w", seen)]);

    expect(models.getModel(POOL_PROVIDER, STRONG)).toMatchObject({
      contextWindow: 32_000,
      maxTokens: 4096,
    });
    await ask(STRONG);
    expect(seen).toEqual(["high"]);
  });

  it.each([
    { modelId: "narrow", cap: 13_107 },
    { modelId: "small", cap: 4096 },
  ])(
    "distinguishes the mixed pool threshold from the $modelId output cap",
    async ({ modelId, cap }) => {
      const { models, work, home, chooseCalls, picks } = setup({
        [STRONG]: [big, { ...small, modelId }],
        [FAST]: [big],
      });
      const { root, ask } = await conversation(models);
      const limits: number[] = [];
      const truncate: FauxResponseFactory = (_, options) => {
        limits.push(options?.maxTokens ?? 0);
        return fauxAssistantMessage("incomplete", { stopReason: "length" });
      };
      work.setResponses([
        fauxAssistantMessage("ok"),
        truncate,
        truncate,
        fauxAssistantMessage("resumed"),
      ]);
      expect((await ask("x".repeat(72_000))).status).toBe("done");
      expect((await ask("continue working")).status).toBe("unanswered");
      expect(limits).toEqual([cap, cap]);
      await root.configure({ model: poolModel(FAST) }, context);
      expect((await ask("continue working")).status).toBe("done");
      expect((await root.context(context)).head).toBeUndefined();
      expect(work.state.callCount).toBe(4);
      expect(home.state.callCount).toBe(0);
      expect(chooseCalls).toEqual([2, 1]);
      expect([...picks.values()]).toEqual([
        { poolId: FAST, connectionId: WORK, modelId: "big" },
      ]);
    },
  );

  it.each([undefined, "low"])(
    "uses the lowest supported effort (%s) only for summary recovery",
    async (lowest) => {
      const { models, work, chooseCalls, home, setChoice } = setup({
        [STRONG]: [big, small],
      });
      if (lowest === "low")
        work.getModel().thinkingLevelMap = { off: null, minimal: null };
      const { root, ask } = await conversation(models);
      const seen: (string | undefined)[] = [];
      const summarize: FauxResponseFactory = (_, options) => {
        seen.push(options?.reasoning);
        if (options?.reasoning !== lowest)
          return fauxAssistantMessage("", { stopReason: "length" });
        return fauxAssistantMessage("complete");
      };
      work.setResponses([
        replies("ok", seen),
        summarize,
        summarize,
        replies("resumed", seen),
      ]);
      expect((await ask("x".repeat(72_000))).status).toBe("done");
      setChoice(1);
      expect((await ask("continue working")).status).toBe("done");
      expect((await root.context(context)).head).toBeDefined();
      expect(seen).toEqual(["high", "high", lowest, "high"]);
      expect(chooseCalls).toEqual([2]);
      expect(home.state.callCount).toBe(0);
    },
  );

  it("gives two requests of a new session the same pick", async () => {
    const { work, ask, chooseCalls, setChoice } = setup({
      [STRONG]: [big, small],
    });
    work.setResponses([fauxAssistantMessage("a"), fauxAssistantMessage("b")]);
    setChoice(0);

    const answers = await Promise.all([
      ask(STRONG, undefined, "s1"),
      ask(STRONG, undefined, "s1"),
    ]);

    expect(answers.map((answer) => answer.provider)).toEqual([WORK, WORK]);
    expect(chooseCalls).toEqual([2]);
  });

  it("keeps a session on its pick until it leaves the pool", async () => {
    const { work, home, ask, picks, chooseCalls, setPools, setChoice } = setup({
      [STRONG]: [big, small],
    });
    work.setResponses([fauxAssistantMessage("w1"), fauxAssistantMessage("w2")]);
    home.setResponses([fauxAssistantMessage("h1")]);
    setChoice(0);

    await expect(ask(STRONG, undefined, "s1")).resolves.toMatchObject({
      provider: WORK,
    });
    setChoice(1);
    await expect(ask(STRONG, undefined, "s1")).resolves.toMatchObject({
      provider: WORK,
    });
    expect(chooseCalls).toEqual([2]);
    expect(picks.get("s1")).toEqual({
      poolId: STRONG,
      connectionId: WORK,
      modelId: "big",
    });

    setPools({ [STRONG]: [small] });
    await expect(ask(STRONG, undefined, "s1")).resolves.toMatchObject({
      provider: HOME,
    });
    expect(picks.get("s1")).toMatchObject({ connectionId: HOME });
  });

  it("picks again when the session moves to another pool", async () => {
    const { work, home, ask, picks, setChoice } = setup({
      [STRONG]: [big],
      [FAST]: [small],
    });
    work.setResponses([fauxAssistantMessage("w")]);
    home.setResponses([fauxAssistantMessage("h")]);
    setChoice(0);

    await ask(STRONG, undefined, "s1");
    await expect(ask(FAST, undefined, "s1")).resolves.toMatchObject({
      provider: HOME,
    });
    expect(picks.get("s1")).toMatchObject({ poolId: FAST });
  });

  it("applies a pool change from the next request", async () => {
    const { work, home, ask, setPools } = setup({ [STRONG]: [big] });
    work.setResponses([fauxAssistantMessage("from work")]);
    home.setResponses([fauxAssistantMessage("from home")]);

    await expect(ask(STRONG)).resolves.toMatchObject({ provider: WORK });
    setPools({ [STRONG]: [small] });
    await expect(ask(STRONG)).resolves.toMatchObject({ provider: HOME });
  });

  it("does not replace a session pick after a request error", async () => {
    const { work, ask, chooseCalls, setChoice } = setup({
      [STRONG]: [big, small],
    });
    work.setResponses([
      {
        ...fauxAssistantMessage(""),
        stopReason: "error",
        errorMessage: "Provider unavailable",
      },
      fauxAssistantMessage("recovered"),
    ]);

    await expect(ask(STRONG, undefined, "s1")).resolves.toMatchObject({
      provider: WORK,
      stopReason: "error",
    });
    setChoice(1);
    await expect(ask(STRONG, undefined, "s1")).resolves.toMatchObject({
      provider: WORK,
      stopReason: "stop",
    });
    expect(chooseCalls).toEqual([2]);
  });

  it("passes requests for a real model through", async () => {
    const { work, models } = setup({});
    work.setResponses([
      fauxAssistantMessage("direct"),
      fauxAssistantMessage("direct"),
    ]);
    const model = models.getModel(WORK, "big");
    if (model === undefined) throw new Error("model missing");

    await expect(
      models.completeSimple(model, {
        messages: [{ role: "user", content: "Hi", timestamp: 0 }],
      }),
    ).resolves.toMatchObject({ provider: WORK, stopReason: "stop" });
    await expect(
      models.complete(model, {
        messages: [{ role: "user", content: "Hi", timestamp: 0 }],
      }),
    ).resolves.toMatchObject({ provider: WORK, stopReason: "stop" });
  });

  it("fetches and cancels a deferred answer on the model that started it", async () => {
    const { work, home, models, setPools } = setup({ [STRONG]: [big] });
    work.setResponses([
      fauxAssistantMessage("later"),
      fauxAssistantMessage("streamed"),
      fauxAssistantMessage("never"),
    ]);
    const { provider, modelId } = poolModel(STRONG);
    const pool = models.getModel(provider, modelId);
    if (pool === undefined) throw new Error("model missing");
    const context = {
      messages: [{ role: "user" as const, content: "Hi", timestamp: 0 }],
    };
    const first = await models.completeSimple(pool, context, {
      deferred: true,
    });
    const streamed = await models.completeSimple(pool, context, {
      deferred: true,
    });
    const second = await models.completeSimple(pool, context, {
      deferred: true,
    });
    if (
      first.deferred === undefined ||
      streamed.deferred === undefined ||
      second.deferred === undefined
    ) {
      throw new Error("no deferred handle");
    }

    setPools({ [STRONG]: [small] });

    await expect(
      models.fetchDeferred(pool, first.deferred),
    ).resolves.toMatchObject({
      provider: WORK,
      content: [{ type: "text", text: "later" }],
    });
    await expect(
      models.streamDeferred(pool, streamed.deferred).result(),
    ).resolves.toMatchObject({
      provider: WORK,
      content: [{ type: "text", text: "streamed" }],
    });
    await models.cancelDeferred(pool, second.deferred);
    expect(work.state.cancelledDeferred).toHaveLength(1);
    expect(home.state.deferredFetchCount).toBe(0);
    expect(home.state.cancelledDeferred).toHaveLength(0);
  });

  it("refuses API-specific requests on a pool model", async () => {
    const { models } = setup({ [STRONG]: [big] });
    const model = models.getModel(POOL_PROVIDER, STRONG);
    if (model === undefined) throw new Error("model missing");

    await expect(
      models.complete(model, {
        messages: [{ role: "user", content: "Hi", timestamp: 0 }],
      }),
    ).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "A model pool supports only simple streaming requests.",
    });
  });
});
