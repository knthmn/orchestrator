import {
  type Api,
  type ApiKeyAuth,
  type AssistantMessage,
  type AssistantMessageEvent,
  type AssistantMessageEventStream,
  type DeferredHandle,
  lazyStream,
  type Message,
  type Model,
  type Provider,
  type ProviderAuth,
  type TranscriptContext,
} from "@earendil-works/pi-ai";

import {
  type BuiltinConnectionKind,
  MODEL_CONNECTION_KINDS,
  type ModelConnectionAuthMethod,
  type ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import { BUILTIN_SUPPLIERS } from "@/server/models/builtinSuppliers";

export type BuiltinConnection = {
  id: ModelConnectionId;
  kind: BuiltinConnectionKind;
  name: string;
};

function storedKeyOnly(native: ApiKeyAuth): ApiKeyAuth {
  return {
    name: native.name,
    resolve: (input) =>
      input.credential?.key
        ? native.resolve(input)
        : Promise.resolve(undefined),
  };
}

function connectionAuth(
  native: ProviderAuth,
  allowed: readonly ModelConnectionAuthMethod[],
): ProviderAuth {
  const { apiKey, oauth } = native;
  return {
    ...(allowed.includes("apiKey") && apiKey !== undefined
      ? { apiKey: storedKeyOnly(apiKey) }
      : {}),
    ...(allowed.includes("oauth") && oauth !== undefined ? { oauth } : {}),
  };
}

export function builtinConnectionProvider(
  connection: BuiltinConnection,
  native: Provider = BUILTIN_SUPPLIERS[connection.kind].factory(),
  models?: readonly Model<Api>[],
): Provider {
  const { id } = connection;
  const nativeId = native.id;

  const toPublic = <T extends { provider: string }>(value: T): T =>
    value.provider === nativeId ? { ...value, provider: id } : value;
  const toNative = <T extends { provider: string }>(value: T): T =>
    value.provider === id ? { ...value, provider: nativeId } : value;

  const handleToNative = (handle: DeferredHandle): DeferredHandle =>
    toNative(handle);

  const messageToPublic = (message: AssistantMessage): AssistantMessage => {
    const translated = toPublic(message);
    return translated.deferred === undefined
      ? translated
      : { ...translated, deferred: toPublic(translated.deferred) };
  };

  const messageToNative = (message: Message): Message => {
    if (message.role !== "assistant" || message.provider !== id) return message;
    const translated = toNative(message);
    return translated.deferred === undefined
      ? translated
      : { ...translated, deferred: toNative(translated.deferred) };
  };

  const contextToNative = (context: TranscriptContext): TranscriptContext => ({
    ...context,
    messages: context.messages.map(messageToNative),
  });

  const eventToPublic = (
    event: AssistantMessageEvent,
  ): AssistantMessageEvent => {
    switch (event.type) {
      case "done":
        return { ...event, message: messageToPublic(event.message) };
      case "error":
        return { ...event, error: messageToPublic(event.error) };
      default:
        return { ...event, partial: messageToPublic(event.partial) };
    }
  };

  async function* translated(
    source: AssistantMessageEventStream,
  ): AsyncGenerator<AssistantMessageEvent> {
    for await (const event of source) yield eventToPublic(event);
  }

  const relay = (
    model: Model<Api>,
    start: () => AssistantMessageEventStream,
  ): AssistantMessageEventStream =>
    lazyStream(
      model,
      () =>
        new Promise((resolve) => {
          resolve(translated(start()));
        }),
    );

  const provider: Provider = {
    id,
    name: connection.name,
    ...(native.baseUrl === undefined ? {} : { baseUrl: native.baseUrl }),
    ...(native.headers === undefined ? {} : { headers: native.headers }),
    auth: connectionAuth(
      native.auth,
      MODEL_CONNECTION_KINDS[connection.kind].authMethods,
    ),
    getModels: () => (models ?? native.getModels()).map(toPublic),
    filterModels: (models, credential) => {
      if (native.filterModels === undefined) return models;
      return native
        .filterModels(models.map(toNative), credential)
        .map(toPublic);
    },
    stream: (model, context, options) =>
      relay(model, () =>
        native.stream(toNative(model), contextToNative(context), options),
      ),
    streamSimple: (model, context, options) =>
      relay(model, () =>
        native.streamSimple(toNative(model), contextToNative(context), options),
      ),
  };

  const fetchDeferred = native.fetchDeferred?.bind(native);
  const cancelDeferred = native.cancelDeferred?.bind(native);
  if (fetchDeferred !== undefined) {
    provider.fetchDeferred = (model, handle, options) =>
      relay(model, () =>
        fetchDeferred(toNative(model), handleToNative(handle), options),
      );
  }
  if (cancelDeferred !== undefined) {
    provider.cancelDeferred = (model, handle, options) =>
      cancelDeferred(toNative(model), handleToNative(handle), options);
  }
  return provider;
}
