import {
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context,
  createAssistantMessageEventStream,
  type DeferredHandle,
  type Model,
  type Models,
  type ModelsDeferredCancelOptions,
  type ModelsDeferredFetchOptions,
  type ModelsSimpleStreamOptions,
} from "@earendil-works/pi-ai";

import { ModelTierName, type TierModel } from "@/definitions/modelTier.defn";

export const TIER_PROVIDER = "tier";

export type TierModels = Partial<Record<ModelTierName, TierModel>>;

export function tierModel(tier: ModelTierName) {
  return { provider: TIER_PROVIDER, modelId: tier };
}

type Resolved =
  | { ok: true; model: Model<Api>; tierModel: TierModel }
  | { ok: false; message: string };

function tierOf(model: Model<Api>): ModelTierName | undefined {
  if (model.provider !== TIER_PROVIDER) return undefined;
  const tier = ModelTierName.safeParse(model.id);
  return tier.success ? tier.data : undefined;
}

function tierOptions(
  options: ModelsSimpleStreamOptions | undefined,
  selected: TierModel,
): ModelsSimpleStreamOptions {
  const { reasoning: _reasoning, ...rest } = options ?? {};
  return selected.thinkingLevel === "off"
    ? rest
    : { ...rest, reasoning: selected.thinkingLevel };
}

function failedMessage(model: Model<Api>, message: string): AssistantMessage {
  return {
    role: "assistant",
    content: [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: "error",
    errorMessage: message,
    timestamp: Date.now(),
  };
}

function failedStream(model: Model<Api>, message: string) {
  const out = createAssistantMessageEventStream();
  out.push({
    type: "error",
    reason: "error",
    error: failedMessage(model, message),
  });
  return out;
}

export function withTiers(models: Models, tiers: () => TierModels): Models {
  function resolve(tier: ModelTierName): Resolved {
    const selected = tiers()[tier];
    if (selected === undefined) {
      return { ok: false, message: `The ${tier} model tier has no model.` };
    }
    const model = models.getModel(selected.connectionId, selected.modelId);
    if (model === undefined) {
      return {
        ok: false,
        message: `The model of the ${tier} tier is not available.`,
      };
    }
    return { ok: true, model, tierModel: selected };
  }

  function getModel(provider: string, id: string): Model<Api> | undefined {
    if (provider !== TIER_PROVIDER) return models.getModel(provider, id);
    const tier = ModelTierName.safeParse(id);
    if (!tier.success) return undefined;
    const resolved = resolve(tier.data);
    if (!resolved.ok) return undefined;
    return { ...resolved.model, provider: TIER_PROVIDER, id: tier.data };
  }

  function deferredModel(
    model: Model<Api>,
    handle: DeferredHandle,
  ): Model<Api> {
    if (tierOf(model) === undefined) return model;
    return models.getModel(handle.provider, handle.modelId) ?? model;
  }

  function streamSimple(
    model: Model<Api>,
    context: Context,
    options?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream {
    const tier = tierOf(model);
    if (tier === undefined) return models.streamSimple(model, context, options);
    const resolved = resolve(tier);
    if (!resolved.ok) return failedStream(model, resolved.message);
    return models.streamSimple(
      resolved.model,
      context,
      tierOptions(options, resolved.tierModel),
    );
  }

  function stream(
    model: Model<Api>,
    context: Context,
    options?: Parameters<Models["stream"]>[2],
  ): AssistantMessageEventStream {
    if (tierOf(model) !== undefined) {
      return failedStream(
        model,
        "A model tier supports only simple streaming requests.",
      );
    }
    return models.stream(model, context, options);
  }

  return new Proxy(models, {
    get(target, property, receiver) {
      switch (property) {
        case "getModel":
          return getModel;
        case "streamSimple":
          return streamSimple;
        case "completeSimple":
          return (
            model: Model<Api>,
            context: Context,
            options?: ModelsSimpleStreamOptions,
          ) => streamSimple(model, context, options).result();
        case "stream":
          return stream;
        case "complete":
          return (
            model: Model<Api>,
            context: Context,
            options?: Parameters<Models["stream"]>[2],
          ) => stream(model, context, options).result();
        case "streamDeferred":
          return (
            model: Model<Api>,
            handle: DeferredHandle,
            options?: ModelsDeferredFetchOptions,
          ) =>
            target.streamDeferred(
              deferredModel(model, handle),
              handle,
              options,
            );
        case "fetchDeferred":
          return (
            model: Model<Api>,
            handle: DeferredHandle,
            options?: ModelsDeferredFetchOptions,
          ) =>
            target.fetchDeferred(deferredModel(model, handle), handle, options);
        case "cancelDeferred":
          return (
            model: Model<Api>,
            handle: DeferredHandle,
            options?: ModelsDeferredCancelOptions,
          ) =>
            target.cancelDeferred(
              deferredModel(model, handle),
              handle,
              options,
            );
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}
