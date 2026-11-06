import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type {
  EndpointModel,
  ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import {
  ModelTierSetInput,
  type TierModel,
} from "@/definitions/modelTier.defn";
import type { Cradle } from "@/server/cradle";
import { modelConnectionTable } from "@/server/database/models.schema";
import { modelTiersRouter as router } from "@/server/endpoints/modelTiers.router";
import { tierModel } from "@/server/models/tiers";
import { useTestDependencies } from "@/server/testUtils";

const WORK: ModelConnectionId = "conn-work00000000";
const LOCAL: ModelConnectionId = "conn-local0000000";

const llama: EndpointModel = {
  id: "llama",
  name: "Llama",
  contextWindow: 32_768,
  maxTokens: 4096,
  images: false,
  reasoning: false,
};
const qwen: EndpointModel = { ...llama, id: "qwen", name: "Qwen" };

const sonnet: TierModel = {
  connectionId: WORK,
  modelId: "claude-sonnet-5-5",
  thinkingLevel: "high",
};
const local: TierModel = {
  connectionId: LOCAL,
  modelId: "qwen",
  thinkingLevel: "off",
};

describe("modelTiers router", () => {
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
  const set = (input: ModelTierSetInput) => call(router.set, input, context());
  const tierOf = async (tier: "small" | "medium" | "large") =>
    (await list()).tiers.find((item) => item.tier === tier);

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
      ]);
    await getContainer().resolve("modelProviders").reload();
  });

  it("starts with no tier models", async () => {
    await expect(list()).resolves.toEqual({
      tiers: [
        { tier: "small", model: null, available: false },
        { tier: "medium", model: null, available: false },
        { tier: "large", model: null, available: false },
      ],
    });
  });

  it("sets subscription and endpoint models and keeps them in the database", async () => {
    await set({ tier: "medium", model: sonnet });
    await set({ tier: "small", model: local });
    await set({ tier: "large", model: { ...sonnet, thinkingLevel: "max" } });

    await getContainer().resolve("modelTiers").reload();
    await expect(list()).resolves.toEqual({
      tiers: [
        { tier: "small", model: local, available: true },
        { tier: "medium", model: sonnet, available: true },
        {
          tier: "large",
          model: { ...sonnet, thinkingLevel: "max" },
          available: true,
        },
      ],
    });
  });

  it("clears small and large but not medium", async () => {
    await set({ tier: "medium", model: sonnet });
    await set({ tier: "small", model: local });

    await set({ tier: "small", model: null });
    await expect(tierOf("small")).resolves.toMatchObject({ model: null });
    await expect(set({ tier: "medium", model: null })).rejects.toMatchObject({
      code: "MEDIUM_REQUIRED",
    });
    await expect(tierOf("medium")).resolves.toMatchObject({ model: sonnet });
  });

  it("refuses an unknown model and an unsupported thinking level", async () => {
    await expect(
      set({ tier: "medium", model: { ...local, modelId: "missing" } }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      set({
        tier: "medium",
        model: { ...local, connectionId: "conn-gone00000000" },
      }),
    ).rejects.toMatchObject({ code: "MODEL_NOT_FOUND" });
    await expect(
      set({ tier: "medium", model: { ...local, thinkingLevel: "high" } }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_THINKING_LEVEL" });
  });

  it("refuses a connection that the database no longer has", async () => {
    await getContainer()
      .resolve("database")
      .delete(modelConnectionTable)
      .where(eq(modelConnectionTable.id, LOCAL));

    await expect(set({ tier: "small", model: local })).rejects.toMatchObject({
      code: "MODEL_NOT_FOUND",
    });
  });

  it("rejects an unknown tier and thinking level", () => {
    expect(
      ModelTierSetInput.safeParse({ tier: "huge", model: null }).success,
    ).toBe(false);
    expect(
      ModelTierSetInput.safeParse({
        tier: "small",
        model: { ...local, thinkingLevel: "extreme" },
      }).success,
    ).toBe(false);
  });

  it("removes the tier models of a removed connection", async () => {
    await set({ tier: "medium", model: sonnet });
    await set({ tier: "small", model: local });

    await getContainer().resolve("modelProviders").remove(LOCAL);

    await expect(tierOf("small")).resolves.toMatchObject({ model: null });
    await expect(tierOf("medium")).resolves.toMatchObject({ model: sonnet });
  });

  it("keeps a connection removal when the tiers cannot reload", async () => {
    await set({ tier: "small", model: local });
    const tiersService = getContainer().resolve("modelTiers");
    const reload = vi
      .spyOn(tiersService, "reload")
      .mockRejectedValueOnce(new Error("database down"));

    await expect(
      getContainer().resolve("modelProviders").remove(LOCAL),
    ).resolves.toSatisfy((result: { isOk: () => boolean }) => result.isOk());
    reload.mockRestore();

    await expect(tierOf("small")).resolves.toMatchObject({ model: null });
  });

  it("marks a dropped endpoint model as not available and fails its requests", async () => {
    await set({ tier: "small", model: local });
    await getContainer()
      .resolve("modelProviders")
      .saveEndpoint({
        id: LOCAL,
        name: "Local",
        baseUrl: "http://127.0.0.1:9/v1",
        models: [llama],
      });

    await expect(tierOf("small")).resolves.toEqual({
      tier: "small",
      model: local,
      available: false,
    });
    const models = await getContainer().resolve("modelTiers").models();
    const { provider, modelId } = tierModel("small");
    expect(models.getModel(provider, modelId)).toBeUndefined();
  });

  it("applies a change to the next request on the same models", async () => {
    await set({ tier: "medium", model: sonnet });
    const models = await getContainer().resolve("modelTiers").models();
    const { provider, modelId } = tierModel("medium");
    expect(models.getModel(provider, modelId)).toMatchObject({
      api: "claude-code-stream-json",
    });

    await set({ tier: "medium", model: local });

    expect(models.getModel(provider, modelId)).toMatchObject({
      api: "openai-completions",
      provider: "tier",
      id: "medium",
    });
  });
});
