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
  getSupportedThinkingLevels,
} from "@earendil-works/pi-ai";

import {
  MODEL_CONNECTION_KINDS,
  type ModelConnectionId,
  type ModelConnectionKind,
  ThinkingLevel,
} from "@/definitions/modelConnection.defn";
import type { ModelPoolId, PoolEntry } from "@/definitions/modelPool.defn";

export const POOL_PROVIDER = "pool";

export type PoolConnection = {
  id: ModelConnectionId;
  kind: ModelConnectionKind;
};

export type PoolSet = {
  pools: ReadonlyMap<string, { name: string; entries: readonly PoolEntry[] }>;
  connections: readonly PoolConnection[];
};

export function poolModel(poolId: ModelPoolId) {
  return { provider: POOL_PROVIDER, modelId: poolId };
}

export function poolIdOf(
  model: { provider: string; modelId: string } | undefined,
): ModelPoolId | null {
  return model?.provider === POOL_PROVIDER ? model.modelId : null;
}

export type PoolCandidate = {
  connectionId: ModelConnectionId;
  modelId: string;
  thinkingLevel: PoolEntry["thinkingLevel"];
  model: Model<Api>;
};

export type PoolPick = {
  poolId: string;
  connectionId: ModelConnectionId;
  modelId: string;
};

export type PoolPicks = {
  get: (sessionKey: string) => Promise<PoolPick | undefined>;
  set: (sessionKey: string, pick: PoolPick) => Promise<void>;
};

type Resolved =
  | { ok: true; candidate: PoolCandidate }
  | { ok: false; message: string };

function poolOf(model: Model<Api>): string | undefined {
  return model.provider === POOL_PROVIDER ? model.id : undefined;
}

export function poolCandidates(
  connections: readonly PoolConnection[],
  entry: PoolEntry,
): ModelConnectionId[] {
  const { target } = entry;
  if (target.kind === "connection") {
    return connections.some((item) => item.id === target.connectionId)
      ? [target.connectionId]
      : [];
  }
  return connections
    .filter(
      (item) => MODEL_CONNECTION_KINDS[item.kind].supplier === target.supplier,
    )
    .map((item) => item.id);
}

const THINKING_ORDER = ThinkingLevel.options;

export function poolPairs(
  models: Pick<Models, "getModel">,
  connections: readonly PoolConnection[],
  entries: readonly PoolEntry[],
): PoolCandidate[] {
  const pairs = new Map<string, PoolCandidate>();
  for (const entry of entries) {
    for (const connectionId of poolCandidates(connections, entry)) {
      const key = JSON.stringify([connectionId, entry.modelId]);
      const known = pairs.get(key);
      if (
        known !== undefined &&
        THINKING_ORDER.indexOf(known.thinkingLevel) >=
          THINKING_ORDER.indexOf(entry.thinkingLevel)
      ) {
        continue;
      }
      const model = models.getModel(connectionId, entry.modelId);
      if (
        model !== undefined &&
        getSupportedThinkingLevels(model).includes(entry.thinkingLevel)
      ) {
        pairs.set(key, {
          connectionId,
          modelId: entry.modelId,
          thinkingLevel: entry.thinkingLevel,
          model,
        });
      }
    }
  }
  return [...pairs.values()];
}

function entryOptions(
  options: (ModelsSimpleStreamOptions & { compactionRetry?: true }) | undefined,
  selected: PoolCandidate,
): ModelsSimpleStreamOptions {
  const { reasoning: _reasoning, compactionRetry, ...rest } = options ?? {};
  const level = compactionRetry
    ? getSupportedThinkingLevels(selected.model)[0]
    : selected.thinkingLevel;
  return level === undefined || level === "off"
    ? rest
    : { ...rest, reasoning: level };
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

export function withPools(
  models: Models,
  poolSet: () => PoolSet,
  picks: PoolPicks,
  choose: (candidates: readonly PoolCandidate[]) => Promise<PoolCandidate>,
  onRequest?: (candidate: PoolCandidate, sessionKey: string) => Promise<void>,
): Models {
  function candidatesOf(
    poolId: string,
  ):
    | { ok: true; candidates: PoolCandidate[] }
    | { ok: false; message: string } {
    const { pools, connections } = poolSet();
    const pool = pools.get(poolId);
    if (pool === undefined) {
      return { ok: false, message: "The model pool no longer exists." };
    }
    const candidates = poolPairs(models, connections, pool.entries);
    if (candidates.length === 0) {
      return {
        ok: false,
        message: `The ${pool.name} pool has no available model.`,
      };
    }
    return { ok: true, candidates };
  }

  const resolving = new Map<string, Promise<Resolved>>();

  function resolve(
    poolId: string,
    sessionKey: string | undefined,
  ): Promise<Resolved> {
    if (sessionKey === undefined) return pick(poolId, undefined);
    const previous = resolving.get(sessionKey) ?? Promise.resolve(undefined);
    const next = previous
      .catch(() => undefined)
      .then(() => pick(poolId, sessionKey));
    resolving.set(sessionKey, next);
    const clear = () => {
      if (resolving.get(sessionKey) === next) resolving.delete(sessionKey);
    };
    void next.then(clear, clear);
    return next;
  }

  async function pick(
    poolId: string,
    sessionKey: string | undefined,
  ): Promise<Resolved> {
    const found = candidatesOf(poolId);
    if (!found.ok) return found;
    const { candidates } = found;
    const stored =
      sessionKey === undefined ? undefined : await picks.get(sessionKey);
    const kept =
      stored?.poolId === poolId
        ? candidates.find(
            (item) =>
              item.connectionId === stored.connectionId &&
              item.modelId === stored.modelId,
          )
        : undefined;
    if (kept !== undefined) return { ok: true, candidate: kept };
    const chosen = await choose(candidates);
    if (sessionKey !== undefined) {
      await picks.set(sessionKey, {
        poolId,
        connectionId: chosen.connectionId,
        modelId: chosen.modelId,
      });
    }
    return { ok: true, candidate: chosen };
  }

  function getModel(provider: string, id: string): Model<Api> | undefined {
    if (provider !== POOL_PROVIDER) return models.getModel(provider, id);
    const found = candidatesOf(id);
    const first = found.ok ? found.candidates[0] : undefined;
    if (!found.ok || first === undefined) return undefined;
    return {
      ...first.model,
      provider: POOL_PROVIDER,
      id,
      contextWindow: Math.min(
        ...found.candidates.map((item) => item.model.contextWindow),
      ),
      maxTokens: Math.min(
        ...found.candidates.map((item) => item.model.maxTokens),
      ),
    };
  }

  function deferredModel(
    model: Model<Api>,
    handle: DeferredHandle,
  ): Model<Api> {
    if (poolOf(model) === undefined) return model;
    return models.getModel(handle.provider, handle.modelId) ?? model;
  }

  function streamSimple(
    model: Model<Api>,
    context: Context,
    options?: ModelsSimpleStreamOptions,
  ): AssistantMessageEventStream {
    const poolId = poolOf(model);
    if (poolId === undefined) {
      return models.streamSimple(model, context, options);
    }
    const out = createAssistantMessageEventStream();
    void (async () => {
      try {
        const resolved = await resolve(poolId, options?.sessionId);
        if (!resolved.ok) {
          out.push({
            type: "error",
            reason: "error",
            error: failedMessage(model, resolved.message),
          });
          return;
        }
        const activitySession = options?.signal?.aborted
          ? undefined
          : options?.sessionId;
        const inner = models.streamSimple(
          resolved.candidate.model,
          context,
          entryOptions(options, resolved.candidate),
        );
        if (activitySession !== undefined) {
          await onRequest?.(resolved.candidate, activitySession);
        }
        for await (const event of inner) out.push(event);
        out.end(await inner.result());
      } catch (error) {
        out.push({
          type: "error",
          reason: "error",
          error: failedMessage(
            model,
            error instanceof Error ? error.message : String(error),
          ),
        });
      }
    })();
    return out;
  }

  function stream(
    model: Model<Api>,
    context: Context,
    options?: Parameters<Models["stream"]>[2],
  ): AssistantMessageEventStream {
    if (poolOf(model) !== undefined) {
      const out = createAssistantMessageEventStream();
      out.push({
        type: "error",
        reason: "error",
        error: failedMessage(
          model,
          "A model pool supports only simple streaming requests.",
        ),
      });
      return out;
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
