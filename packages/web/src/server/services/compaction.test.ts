import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import {
  createModels,
  fauxAssistantMessage as answer,
  fauxProvider,
  type FauxResponseFactory,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import {
  createRegistry,
  defineExtension,
  defineTool,
  Harness,
  LiveDoc,
  MemoryStorage,
  UsageDoc,
} from "@earendil-works/pi-durable";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

const old = "Previous task: " + "x".repeat(16_000);
const truncated = () => answer("partial checkpoint", { stopReason: "length" });

async function setup({
  backgroundTokens = 0,
  maxTokens = 16_384,
  maxRetries = 3,
  storage = new MemoryStorage(),
  now = Date.now,
} = {}) {
  const provider = fauxProvider({
    models: [{ id: "test", contextWindow: 20_000, maxTokens }],
  });
  const models = createModels();
  models.setProvider(provider.provider);
  const execute = vi.fn(() =>
    Promise.resolve({ output: [{ type: "text" as const, text: "recorded" }] }),
  );
  const registry = createRegistry();
  registry.install(
    defineExtension({
      name: "test",
      tools: [
        defineTool({
          name: "record",
          description: "Record a change",
          parameters: { type: "object", properties: {} },
          execute,
        }),
      ],
    }),
  );
  const harness = await Harness.open(
    storage,
    {
      now,
      models,
      registry,
      settings: {
        afterFailedRun: "continue",
        steeringMode: "all",
        compaction: { keepRecentTokens: 3, backgroundTokens },
        retry: { maxRetries, baseDelayMs: 1 },
      },
    },
    context,
  );
  onTestFinished(() => harness.close(context));
  const root = await harness.root(context, {
    agent: { model: { provider: provider.provider.id, modelId: "test" } },
  });
  const send = (content: string) =>
    root.submit({ type: "input", content, whenBusy: "followUp" }, context);
  const live = () => harness.snapshot(LiveDoc, root.id, context);
  return { harness, root, provider, send, execute, live };
}

describe("summary token limits", () => {
  it("recovers a blocked tool turn and answers a queued message once", async () => {
    const { root, provider, send, execute, live } = await setup();
    const release = Promise.withResolvers<undefined>();
    const requests: string[] = [];
    const summaries: number[] = [];
    const summarize: FauxResponseFactory = async ({ messages }, options) => {
      requests.push(JSON.stringify(messages));
      summaries.push(options?.maxTokens ?? 0);
      if (summaries.length === 1) return truncated();
      await release.promise;
      return answer("complete checkpoint");
    };
    provider.setResponses([
      answer(fauxToolCall("record", {}), { stopReason: "toolUse" }),
      summarize,
      summarize,
      answer("first reply"),
      answer("second reply"),
    ]);
    const first = await send(old);
    try {
      await expect.poll(() => summaries.length).toBe(2);
      expect((await live())?.compactions).toMatchObject([
        { blocking: true, attempt: 2 },
      ]);
      const second = await send("another request");
      release.resolve(undefined);
      expect((await first.wait(context)).status).toBe("done");
      expect((await second.wait(context)).status).toBe("done");
    } finally {
      release.resolve(undefined);
    }
    expect(summaries).toEqual([13_107, 13_107]);
    expect(requests[1]).toContain(old);
    expect(requests[1]).toContain("at most 2048 tokens");
    expect(requests[1]).not.toContain("partial checkpoint");
    const active = JSON.stringify((await root.context(context)).messages);
    expect(active).toContain("complete checkpoint");
    expect(active).toContain("recorded");
    expect(active.match(/another request/g)).toHaveLength(1);
    expect(active).not.toContain("partial checkpoint");
    expect(execute).toHaveBeenCalledOnce();
    expect(provider.state.callCount).toBe(5);
    expect((await live())?.compactionFailure).toBeUndefined();
  });

  it("keeps history and accounts for both attempts when recovery is truncated", async () => {
    const { harness, provider, root, send, live } = await setup({
      maxTokens: 512,
    });
    const limits: number[] = [];
    const fail: FauxResponseFactory = (_, options) => {
      limits.push(options?.maxTokens ?? 0);
      return truncated();
    };
    provider.setResponses([answer("ok"), fail, fail]);
    await (await send(old)).wait(context);
    const result = await (await send("keep this message")).wait(context);
    expect(result).toMatchObject({
      status: "unanswered",
      reason: "model_error",
      detail:
        "Compaction failed: Summarization hit the token limit; the summary is incomplete",
    });
    expect((await live())?.runFailure?.detail).toContain(
      "Summarization hit the token limit",
    );
    expect(limits).toEqual([512, 512]);
    expect(provider.state.callCount).toBe(3);
    const usage = await harness.snapshot(UsageDoc, root.id, context);
    expect(usage?.models[`${provider.provider.id}/test`]?.output).toBe(11);
    const view = await root.context(context);
    expect(view.head).toBeUndefined();
    expect(JSON.stringify(view.messages)).toContain(old);
    expect(JSON.stringify(view.messages)).toContain("keep this message");
    expect(JSON.stringify(view.messages)).not.toContain("partial checkpoint");
  });

  it("does not exceed the configured retry budget", async () => {
    const { provider, send } = await setup({ maxRetries: 0 });
    provider.setResponses([answer("ok"), truncated()]);
    await (await send(old)).wait(context);
    expect((await (await send("continue now")).wait(context)).status).toBe(
      "unanswered",
    );
    expect(provider.state.callCount).toBe(2);
  });

  it("preserves the retry limit and shorter target across a restart", async () => {
    const storage = new MemoryStorage();
    vi.spyOn(storage, "close").mockResolvedValue(undefined);
    const first = await setup({ storage, now: () => 1000 });
    first.provider.setResponses([answer("ok"), truncated()]);
    await (await first.send(old)).wait(context);
    const pending = await first.send("keep working");
    await expect
      .poll(async () => (await first.live())?.compactions?.[0]?.retry?.at)
      .toBe(1001);
    await first.harness.close(context);

    const { harness, provider } = await setup({ storage, now: () => 2000 });
    const retry = vi.fn<FauxResponseFactory>(() => truncated());
    provider.setResponses([retry]);
    harness.resume();
    const resumed = await harness.submission(pending.id, context);
    expect(await resumed?.wait(context)).toMatchObject({
      status: "unanswered",
      reason: "model_error",
    });
    expect(provider.state.callCount).toBe(1);
    expect(JSON.stringify(retry.mock.calls[0]?.[0].messages)).toContain(
      "at most 2048 tokens",
    );
  });

  it.each([
    {
      retry: truncated(),
      error: "Summarization hit the token limit; the summary is incomplete",
    },
    { retry: answer(""), error: "Summarization produced no text" },
  ])(
    "reports the recovery failure instead of the initial context overflow: $error",
    async ({ retry, error }) => {
      const { provider, send } = await setup();
      provider.setResponses([
        answer("ok"),
        answer("", { stopReason: "error", errorMessage: "prompt is too long" }),
        truncated(),
        retry,
      ]);
      await (await send("start here")).wait(context);
      const next = await send("second request");
      expect(await next.wait(context)).toMatchObject({
        status: "unanswered",
        detail: `Compaction failed: ${error}`,
      });
      expect(provider.state.callCount).toBe(4);
    },
  );

  it("does not let a late background recovery replace a newer blocking summary", async () => {
    const { provider, send, root, live } = await setup({
      backgroundTokens: 1_000,
    });
    const release = Promise.withResolvers<undefined>();
    let summaries = 0;
    const respond: FauxResponseFactory = async (_, options) => {
      if (options?.cacheRetention !== "none") return answer("ok");
      summaries++;
      if (summaries === 1) return truncated();
      if (summaries === 2) {
        await release.promise;
        return answer("older background checkpoint");
      }
      return answer("newer blocking checkpoint");
    };
    provider.setResponses(Array.from({ length: 6 }, () => respond));
    await (await send("x".repeat(12_000))).wait(context);
    await (await send("second message")).wait(context);
    try {
      await expect.poll(() => summaries).toBe(2);
      expect((await live())?.compactions).toMatchObject([
        { blocking: false, attempt: 2 },
      ]);
      const current = await send("third message" + "y".repeat(3_000));
      expect((await current.wait(context)).status).toBe("done");
    } finally {
      release.resolve(undefined);
    }
    await expect.poll(async () => (await live())?.compactions).toBeUndefined();
    const active = JSON.stringify((await root.context(context)).messages);
    expect(active).toContain("newer blocking checkpoint");
    expect(active).not.toContain("older background checkpoint");
    expect(active).toContain("third message");
    expect(summaries).toBe(3);
  });
});
