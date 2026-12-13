import { randomInt } from "node:crypto";

import {
  type ApiKeyAuth,
  type AuthContext,
  createProvider,
  type Model,
  type Provider,
} from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";

import {
  type BuiltinConnectionKind,
  ENDPOINT_KEYLESS_API_KEY,
  type EndpointModel,
  type ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import { builtinConnectionProvider } from "@/server/models/builtinConnectionProvider";
import type { RuntimeCatalog } from "@/server/models/catalogSnapshot";
import {
  type ClaudeCodeRuntime,
  claudeCodeProvider,
} from "@/server/models/claudeCodeProvider";

export const storedCredentialsOnly: AuthContext = {
  env: () => Promise.resolve(undefined),
  fileExists: () => Promise.resolve(false),
};

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

export function newConnectionId(): ModelConnectionId {
  let suffix = "";
  for (let index = 0; index < 12; index++) {
    suffix += ID_ALPHABET.charAt(randomInt(ID_ALPHABET.length));
  }
  return `conn-${suffix}`;
}

export type ConnectionSpec =
  | { id: ModelConnectionId; kind: "anthropic"; name: string }
  | { id: ModelConnectionId; kind: BuiltinConnectionKind; name: string }
  | {
      id: ModelConnectionId;
      kind: "endpoint";
      name: string;
      baseUrl: string;
      models: readonly EndpointModel[];
    };

export function connectionProvider(
  connection: ConnectionSpec,
  runtime: ClaudeCodeRuntime,
  catalog?: RuntimeCatalog,
): Provider {
  switch (connection.kind) {
    case "anthropic":
      return claudeCodeProvider(
        connection.id,
        connection.name,
        runtime,
        catalog,
      );
    case "endpoint":
      return endpointConnectionProvider(connection);
    default:
      return builtinConnectionProvider(connection, undefined, catalog?.models);
  }
}

const endpointAuth: ApiKeyAuth = {
  name: "API key",
  resolve: ({ credential, signal }) => {
    signal.throwIfAborted();
    return Promise.resolve(
      credential?.key
        ? { auth: { apiKey: credential.key }, source: "stored credential" }
        : { auth: { apiKey: ENDPOINT_KEYLESS_API_KEY }, source: "no key" },
    );
  },
};

function endpointModels(
  connection: Extract<ConnectionSpec, { kind: "endpoint" }>,
): Model<"openai-completions">[] {
  return connection.models.map((model) => ({
    id: model.id,
    name: model.name,
    api: "openai-completions",
    provider: connection.id,
    baseUrl: connection.baseUrl,
    reasoning: model.reasoning,
    input: model.images ? ["text", "image"] : ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
  }));
}

function endpointConnectionProvider(
  connection: Extract<ConnectionSpec, { kind: "endpoint" }>,
): Provider<"openai-completions"> {
  return createProvider({
    id: connection.id,
    name: connection.name,
    baseUrl: connection.baseUrl,
    auth: { apiKey: endpointAuth },
    models: endpointModels(connection),
    api: openAICompletionsApi(),
  });
}
