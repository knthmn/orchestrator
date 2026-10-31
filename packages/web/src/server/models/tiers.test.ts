import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import type { ModelTierName } from "@/definitions/modelTier.defn";
import {
  TIER_PROVIDER,
  type TierModels,
  tierModel,
  withTiers,
} from "@/server/models/tiers";

const WORK = "conn-work00000000";
const HOME = "conn-home00000000";

function setup(initial: TierModels) {
  let tiers = initial;
  const work = fauxProvider({
    provider: WORK,
    models: [{ id: "big", reasoning: true, contextWindow: 200_000 }],
  });
  const home = fauxProvider({
    provider: HOME,
    models: [{ id: "small", contextWindow: 32_000 }],
  });
  const raw = createModels();
  raw.setProvider(work.provider);
  raw.setProvider(home.provider);
  const models = withTiers(raw, () => tiers);
  const ask = (tier: ModelTierName, reasoning?: "low") => {
    const { provider, modelId } = tierModel(tier);
    const model = models.getModel(provider, modelId) ?? {
      ...work.getModel(),
      provider,
      id: modelId,
    };
    return models.completeSimple(
      model,
      { messages: [{ role: "user", content: "Hi", timestamp: 0 }] },
      reasoning === undefined ? {} : { reasoning },
    );
  };
  return {
    work,
    home,
    raw,
    models,
    ask,
    setTiers: (next: TierModels) => {
      tiers = next;
    },
  };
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

const big = {
  connectionId: WORK,
  modelId: "big",
  thinkingLevel: "high",
} as const;
const small = {
  connectionId: HOME,
  modelId: "small",
  thinkingLevel: "off",
} as const;

describe("withTiers", () => {
  it("describes a tier with the metadata of its model", () => {
    const { models } = setup({ medium: big });

    expect(models.getModel(TIER_PROVIDER, "medium")).toMatchObject({
      provider: TIER_PROVIDER,
      id: "medium",
      contextWindow: 200_000,
      reasoning: true,
    });
    expect(models.getModel(TIER_PROVIDER, "small")).toBeUndefined();
    expect(models.getModel(TIER_PROVIDER, "huge")).toBeUndefined();
  });

  it("answers with the tier's model and thinking level", async () => {
    const { work, home, ask } = setup({ medium: big, small });
    const seenWork: (string | undefined)[] = [];
    const seenHome: (string | undefined)[] = [];
    work.setResponses([replies("from work", seenWork)]);
    home.setResponses([replies("from home", seenHome)]);

    const medium = await ask("medium", "low");
    const smallAnswer = await ask("small", "low");

    expect(medium).toMatchObject({
      provider: WORK,
      model: "big",
      content: [{ type: "text", text: "from work" }],
    });
    expect(smallAnswer).toMatchObject({ provider: HOME, model: "small" });
    expect(seenWork).toEqual(["high"]);
    expect(seenHome).toEqual([undefined]);
  });

  it("fails a request on a tier without a usable model", async () => {
    const { ask } = setup({
      medium: { ...big, connectionId: "conn-gone00000000" },
    });

    await expect(ask("small")).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "The small model tier has no model.",
    });
    await expect(ask("medium")).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "The model of the medium tier is not available.",
    });
  });

  it("applies a tier change from the next request", async () => {
    const { work, home, ask, setTiers } = setup({ medium: big });
    work.setResponses([fauxAssistantMessage("from work")]);
    home.setResponses([fauxAssistantMessage("from home")]);

    await expect(ask("medium")).resolves.toMatchObject({ provider: WORK });
    setTiers({ medium: small });
    await expect(ask("medium")).resolves.toMatchObject({ provider: HOME });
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
    const { work, home, models, setTiers } = setup({ medium: big });
    work.setResponses([
      fauxAssistantMessage("later"),
      fauxAssistantMessage("streamed"),
      fauxAssistantMessage("never"),
    ]);
    const { provider, modelId } = tierModel("medium");
    const tier = models.getModel(provider, modelId);
    if (tier === undefined) throw new Error("model missing");
    const context = {
      messages: [{ role: "user" as const, content: "Hi", timestamp: 0 }],
    };
    const first = await models.completeSimple(tier, context, {
      deferred: true,
    });
    const streamed = await models.completeSimple(tier, context, {
      deferred: true,
    });
    const second = await models.completeSimple(tier, context, {
      deferred: true,
    });
    if (
      first.deferred === undefined ||
      streamed.deferred === undefined ||
      second.deferred === undefined
    ) {
      throw new Error("no deferred handle");
    }

    setTiers({ medium: small });

    await expect(
      models.fetchDeferred(tier, first.deferred),
    ).resolves.toMatchObject({
      provider: WORK,
      content: [{ type: "text", text: "later" }],
    });
    await expect(
      models.streamDeferred(tier, streamed.deferred).result(),
    ).resolves.toMatchObject({
      provider: WORK,
      content: [{ type: "text", text: "streamed" }],
    });
    await models.cancelDeferred(tier, second.deferred);
    expect(work.state.cancelledDeferred).toHaveLength(1);
    expect(home.state.deferredFetchCount).toBe(0);
    expect(home.state.cancelledDeferred).toHaveLength(0);
  });

  it("refuses API-specific requests on a tier model", async () => {
    const { models } = setup({ medium: big });
    const model = models.getModel(TIER_PROVIDER, "medium");
    if (model === undefined) throw new Error("model missing");

    await expect(
      models.complete(model, {
        messages: [{ role: "user", content: "Hi", timestamp: 0 }],
      }),
    ).resolves.toMatchObject({
      stopReason: "error",
      errorMessage: "A model tier supports only simple streaming requests.",
    });
  });
});
