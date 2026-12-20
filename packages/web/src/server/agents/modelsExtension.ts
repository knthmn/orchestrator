import type { Context } from "@earendil-works/chord/context";
import {
  defineExtension,
  defineTool,
  type Extension,
  section,
  type ToolExecutionApi,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable";
import { Type } from "typebox";
import type * as z from "zod";

import {
  EndpointSaveInput,
  ENDPOINT_DEFAULT_CONTEXT_WINDOW,
  ENDPOINT_DEFAULT_MAX_TOKENS,
  type ModelConnectionDto,
  type ModelConnectionId,
  ModelConnectionRenameInput,
  ProviderKeyConnectionKind,
  ProviderKeySaveInput,
} from "@/definitions/modelConnection.defn";
import {
  type ModelPoolDto,
  ModelPoolSaveInput,
} from "@/definitions/modelPool.defn";
import type { Cradle } from "@/server/cradle";
import type { AgentRow } from "@/server/services/AgentService";
import type {
  ModelPoolRemoveError,
  ModelPoolSaveError,
} from "@/server/services/ModelPoolsService";
import type { ConnectionWriteError } from "@/server/services/ModelProvidersService";
import { administers } from "@/server/services/scopeAuthority";

import { sessionAgent } from "./sessionAgent";
import { failure, json, notAdministrator, text } from "./toolResults";

type Deps = Pick<
  Cradle,
  "agents" | "secrets" | "modelProviders" | "modelPools"
>;

const KEY_ENV = "MODEL_CONNECTION_KEY";

const connectionParameter = Type.String({
  minLength: 1,
  maxLength: 100,
  description: "The model connection's name or ID.",
});

const poolParameter = Type.String({
  minLength: 1,
  maxLength: 100,
  description: "The model pool's name.",
});

const keySecretParameter = Type.Optional(
  Type.String({
    minLength: 1,
    maxLength: 64,
    description:
      "The key of a secret granted to you that holds the provider key. The key value never enters the conversation.",
  }),
);

const capacityParameter = Type.Optional(
  Type.Number({
    exclusiveMinimum: 0,
    description: "Relative capacity of the connection in pools. Default 1.",
  }),
);

const endpointModelParameter = Type.Object({
  id: Type.String({ minLength: 1 }),
  name: Type.Optional(Type.String()),
  context_window: Type.Optional(Type.Integer()),
  max_tokens: Type.Optional(Type.Integer()),
  images: Type.Optional(Type.Boolean()),
  reasoning: Type.Optional(Type.Boolean()),
});

const poolEntryParameter = Type.Object({
  connection: Type.Optional(
    Type.String({
      description:
        "The connection's name or ID. Give exactly one of connection or supplier.",
    }),
  ),
  supplier: Type.Optional(
    Type.String({
      description:
        "A supplier, such as anthropic or endpoint, to use any connection of it.",
    }),
  ),
  model: Type.String({ minLength: 1 }),
  thinking: Type.String({
    description: "off, minimal, low, medium, high, xhigh or max.",
  }),
});

export function createModelsExtension(deps: Deps): Extension {
  const administrator = async (
    read: Pick<ToolExecutionApi, "snapshot">,
    context: Context,
  ): Promise<AgentRow | ToolExecutionResult> => {
    const agent = await sessionAgent(deps.agents, read, context);
    if (agent === undefined)
      return failure("This session is not an agent's desk.");
    return administers(agent) ? agent : notAdministrator;
  };

  const actorOf = (agent: AgentRow) =>
    ({
      kind: "agent",
      id: agent.id,
      name: agent.name,
      address: agent.address,
    }) as const;

  const findConnection = async (
    requested: string,
  ): Promise<ModelConnectionDto | ToolExecutionResult> => {
    const { connections } = await deps.modelProviders.list();
    const wanted = requested.trim().toLowerCase();
    return (
      connections.find((connection) => connection.id === requested.trim()) ??
      connections.find(
        (connection) => connection.name.toLowerCase() === wanted,
      ) ??
      failure(
        `No model connection is named ${requested}. Use list_model_connections to see them.`,
      )
    );
  };

  const findPool = async (
    requested: string,
  ): Promise<ModelPoolDto | ToolExecutionResult> => {
    const { pools } = await deps.modelPools.list();
    const wanted = requested.trim().toLowerCase();
    return (
      pools.find((pool) => pool.name.toLowerCase() === wanted) ??
      failure(
        `No model pool is named ${requested}. Use list_model_pools to see them.`,
      )
    );
  };

  const keyFrom = async (
    agent: AgentRow,
    secretKey: string | undefined,
  ): Promise<string | undefined | ToolExecutionResult> => {
    if (secretKey === undefined) return undefined;
    const resolved = await deps.secrets.resolve(agent.id, {
      [KEY_ENV]: secretKey,
    });
    if (resolved.isOk()) return resolved.value[KEY_ENV];
    switch (resolved.error.type) {
      case "NO_VALUE":
        return failure(
          `The secret ${secretKey} has no value yet. Ask the user to enter it in Settings > Secrets.`,
        );
      case "NOT_GRANTED":
        return failure(
          `The secret ${secretKey} is not granted to you or your scope. Grant it to yourself first.`,
        );
      default:
        return failure(`No secret has the key ${secretKey}.`);
    }
  };

  const isResult = (value: unknown): value is ToolExecutionResult =>
    typeof value === "object" && value !== null && "output" in value;

  const listConnections = defineTool({
    name: "list_model_connections",
    description:
      "List the model connections of Settings > Models: name, ID, kind, status, capacity weight, endpoint address and models with their thinking levels. Never shows keys.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const { connections, claudeCode } = await deps.modelProviders.list();
      return json({
        claude_code: claudeCode,
        connections: connections.map(describeConnection),
      });
    },
  });

  const saveProviderKey = defineTool({
    name: "save_provider_key_connection",
    description: `Add a model connection that uses a provider key, or change one: give connection to change it. Kinds: ${ProviderKeyConnectionKind.options.join(", ")}. A new connection needs key_secret. Subscription sign-ins need a person in Settings. Only on a person's request.`,
    parameters: Type.Object({
      connection: Type.Optional(connectionParameter),
      kind: Type.String(),
      name: Type.String({ minLength: 1, maxLength: 60 }),
      capacity_weight: capacityParameter,
      key_secret: keySecretParameter,
    }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      let id: ModelConnectionId | undefined;
      if (args.connection !== undefined) {
        const found = await findConnection(args.connection);
        if (isResult(found)) return found;
        id = found.id;
      }
      const key = await keyFrom(caller, args.key_secret);
      if (isResult(key)) return key;
      const input = ProviderKeySaveInput.safeParse({
        id,
        kind: args.kind,
        name: args.name,
        capacityWeight: args.capacity_weight,
        key,
      });
      if (!input.success) return invalid(input.error);
      const saved = await deps.modelProviders.saveProviderKey(
        input.data,
        actorOf(caller),
      );
      return saved.isErr()
        ? connectionFailure(saved.error)
        : text(`Saved the model connection ${input.data.name}.`);
    },
  });

  const saveEndpoint = defineTool({
    name: "save_endpoint_connection",
    description: `Add an OpenAI-compatible endpoint connection, or change one: give connection to change it. Each model needs an id; context_window defaults to ${String(ENDPOINT_DEFAULT_CONTEXT_WINDOW)} and max_tokens to ${String(ENDPOINT_DEFAULT_MAX_TOKENS)}. key_secret sets the key; clear_key removes it; moving to another origin removes it too. Only on a person's request.`,
    parameters: Type.Object({
      connection: Type.Optional(connectionParameter),
      name: Type.String({ minLength: 1, maxLength: 60 }),
      base_url: Type.String({ minLength: 1 }),
      models: Type.Array(endpointModelParameter, { minItems: 1 }),
      capacity_weight: capacityParameter,
      key_secret: keySecretParameter,
      clear_key: Type.Optional(Type.Boolean()),
    }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      let id: ModelConnectionId | undefined;
      if (args.connection !== undefined) {
        const found = await findConnection(args.connection);
        if (isResult(found)) return found;
        id = found.id;
      }
      const key = await keyFrom(caller, args.key_secret);
      if (isResult(key)) return key;
      const input = EndpointSaveInput.safeParse({
        id,
        name: args.name,
        baseUrl: args.base_url,
        models: args.models.map((model) => ({
          id: model.id,
          name: model.name ?? model.id,
          contextWindow:
            model.context_window ?? ENDPOINT_DEFAULT_CONTEXT_WINDOW,
          maxTokens: model.max_tokens ?? ENDPOINT_DEFAULT_MAX_TOKENS,
          images: model.images ?? false,
          reasoning: model.reasoning ?? false,
        })),
        capacityWeight: args.capacity_weight,
        key,
        clearKey: args.clear_key,
      });
      if (!input.success) return invalid(input.error);
      const saved = await deps.modelProviders.saveEndpoint(
        input.data,
        actorOf(caller),
      );
      return saved.isErr()
        ? connectionFailure(saved.error)
        : text(`Saved the model connection ${input.data.name}.`);
    },
  });

  const renameConnection = defineTool({
    name: "rename_model_connection",
    description:
      "Rename a model connection of any kind, subscriptions included, and optionally change its capacity weight. Only on a person's request.",
    parameters: Type.Object({
      connection: connectionParameter,
      name: Type.String({ minLength: 1, maxLength: 60 }),
      capacity_weight: capacityParameter,
    }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await findConnection(args.connection);
      if (isResult(found)) return found;
      const input = ModelConnectionRenameInput.safeParse({
        id: found.id,
        name: args.name,
        capacityWeight: args.capacity_weight,
      });
      if (!input.success) return invalid(input.error);
      const renamed = await deps.modelProviders.rename(
        input.data,
        actorOf(caller),
      );
      return renamed.isErr()
        ? connectionFailure(renamed.error)
        : text(`Renamed ${found.name} to ${input.data.name}.`);
    },
  });

  const removeConnection = defineTool({
    name: "remove_model_connection",
    description:
      "Remove a model connection and its stored credential. Pool entries that name it go; supplier entries stay. Only on a person's request.",
    parameters: Type.Object({ connection: connectionParameter }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await findConnection(args.connection);
      if (isResult(found)) return found;
      const removed = await deps.modelProviders.remove(
        found.id,
        actorOf(caller),
      );
      return removed.isErr()
        ? connectionFailure(removed.error)
        : text(`Removed the model connection ${found.name}.`);
    },
  });

  const testConnection = defineTool({
    name: "test_model_connection",
    description:
      "Send a short test request through a model connection. It can use provider quota or cost money, so test only on a person's request. The provider's error text is not shown; Settings shows it.",
    parameters: Type.Object({ connection: connectionParameter }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await findConnection(args.connection);
      if (isResult(found)) return found;
      const tested = await deps.modelProviders.test(found.id);
      if (tested.isErr()) return connectionFailure(tested.error);
      const { value } = tested;
      return json(
        value.ok
          ? { ok: true, model: value.model, duration_ms: value.durationMs }
          : { ok: false, model: value.model, reason: value.reason },
      );
    },
  });

  const refreshCatalog = defineTool({
    name: "refresh_model_catalog",
    description:
      "Refresh the model list of a connection, as Refresh models in Settings does. Endpoint connections list their models by hand.",
    parameters: Type.Object({ connection: connectionParameter }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await findConnection(args.connection);
      if (isResult(found)) return found;
      const refreshed = await deps.modelProviders.refreshCatalog(found.id);
      if (refreshed.isErr())
        return refreshed.error.type === "CATALOG_REFRESH_UNSUPPORTED"
          ? failure(
              "Endpoint connections list their models by hand. Use save_endpoint_connection.",
            )
          : connectionFailure(refreshed.error);
      const connection = refreshed.value.connections.find(
        (candidate) => candidate.id === found.id,
      );
      return json(
        connection === undefined ? null : describeConnection(connection),
      );
    },
  });

  const listPools = defineTool({
    name: "list_model_pools",
    description:
      "List the model pools: name, whether it is the default, whether it can answer, how many agents use it, and its entries.",
    parameters: Type.Object({}),
    replay: "safe",
    execute: async (_args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const [{ pools }, { connections }] = await Promise.all([
        deps.modelPools.list(),
        deps.modelProviders.list(),
      ]);
      const names = new Map(
        connections.map((connection) => [connection.id, connection.name]),
      );
      return json(
        pools.map((pool) => ({
          name: pool.name,
          default: pool.isDefault,
          available: pool.available,
          agents: pool.agentCount,
          entries: pool.entries.map((entry) => ({
            ...(entry.target.kind === "connection"
              ? {
                  connection: entry.target.connectionId,
                  connection_name: names.get(entry.target.connectionId),
                }
              : { supplier: entry.target.supplier }),
            model: entry.modelId,
            thinking: entry.thinkingLevel,
          })),
        })),
      );
    },
  });

  const savePool = defineTool({
    name: "save_model_pool",
    description:
      "Create a model pool, or replace a pool's name and entries: give pool to change it. Agents keep their pool when it is renamed. Only on a person's request.",
    parameters: Type.Object({
      pool: Type.Optional(poolParameter),
      name: Type.String({ minLength: 1, maxLength: 40 }),
      entries: Type.Array(poolEntryParameter, { maxItems: 10 }),
    }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const entries = [];
      for (const entry of args.entries) {
        if ((entry.connection === undefined) === (entry.supplier === undefined))
          return failure(
            "Give exactly one of connection or supplier in each entry.",
          );
        let target: unknown = { kind: "supplier", supplier: entry.supplier };
        if (entry.connection !== undefined) {
          const found = await findConnection(entry.connection);
          if (isResult(found)) return found;
          target = { kind: "connection", connectionId: found.id };
        }
        entries.push({
          target,
          modelId: entry.model,
          thinkingLevel: entry.thinking,
        });
      }
      const input = ModelPoolSaveInput.safeParse({ name: args.name, entries });
      if (!input.success) return invalid(input.error);
      if (args.pool === undefined) {
        const created = await deps.modelPools.create(
          input.data,
          actorOf(caller),
        );
        return created.isErr()
          ? poolFailure(created.error)
          : text(`Created the model pool ${input.data.name}.`);
      }
      const found = await findPool(args.pool);
      if (isResult(found)) return found;
      const updated = await deps.modelPools.update(
        found.id,
        input.data,
        actorOf(caller),
      );
      return updated.isErr()
        ? poolFailure(updated.error)
        : text(`Saved the model pool ${input.data.name}.`);
    },
  });

  const makeDefault = defineTool({
    name: "make_default_model_pool",
    description:
      "Make a pool the default for new agents. Existing agents keep their pool. Only on a person's request.",
    parameters: Type.Object({ pool: poolParameter }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await findPool(args.pool);
      if (isResult(found)) return found;
      const changed = await deps.modelPools.makeDefault(
        found.id,
        actorOf(caller),
      );
      return changed.isErr()
        ? poolFailure(changed.error)
        : text(`${found.name} is now the default model pool.`);
    },
  });

  const removePool = defineTool({
    name: "remove_model_pool",
    description:
      "Remove a model pool. The default pool and pools that agents use, archived agents included, cannot be removed. Only on a person's request.",
    parameters: Type.Object({ pool: poolParameter }),
    replay: "unsafe",
    execute: async (args, api, context) => {
      const caller = await administrator(api, context);
      if (!("administrator" in caller)) return caller;
      const found = await findPool(args.pool);
      if (isResult(found)) return found;
      const removed = await deps.modelPools.remove(found.id, actorOf(caller));
      return removed.isErr()
        ? poolFailure(removed.error)
        : text(`Removed the model pool ${found.name}.`);
    },
  });

  const usage = section(
    "models-administer",
    () =>
      "As an administrator, you manage model connections and pools of Settings > Models: list_model_connections, save_provider_key_connection, save_endpoint_connection, rename_model_connection, remove_model_connection, test_model_connection, refresh_model_catalog, list_model_pools, save_model_pool, make_default_model_pool and remove_model_pool. Change them only on a person's request. Provider keys come from secrets granted to you, by key_secret. Signing in to a subscription needs a person in Settings.",
  );

  return defineExtension({
    name: "models-administer",
    sections: [usage],
    tools: [
      listConnections,
      saveProviderKey,
      saveEndpoint,
      renameConnection,
      removeConnection,
      testConnection,
      refreshCatalog,
      listPools,
      savePool,
      makeDefault,
      removePool,
    ],
  });
}

function describeConnection(connection: ModelConnectionDto) {
  return {
    id: connection.id,
    name: connection.name,
    kind: connection.kind,
    status: connection.status,
    capacity_weight: connection.capacityWeight,
    ...(connection.endpoint === null
      ? {}
      : { base_url: connection.endpoint.baseUrl }),
    ...(connection.catalog?.error == null
      ? {}
      : { catalog_error: connection.catalog.error }),
    models: connection.models.map((model) => ({
      id: model.id,
      thinking: model.thinkingLevels,
    })),
  };
}

function invalid(error: z.ZodError): ToolExecutionResult {
  return failure(
    `Invalid arguments: ${error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")}.`,
  );
}

function connectionFailure(
  error:
    | ConnectionWriteError
    | { type: "CONNECTION_NOT_FOUND" }
    | { type: "NOT_ADMINISTRATOR" },
): ToolExecutionResult {
  switch (error.type) {
    case "CONNECTION_NOT_FOUND":
      return failure(
        "That model connection no longer exists, or it is of another kind.",
      );
    case "DUPLICATE_NAME":
      return failure("Another model connection has that name.");
    case "TOO_MANY_CONNECTIONS":
      return failure("This kind has the most connections allowed.");
    case "KEY_TEST_FAILED":
      return failure("The provider refused the key. The old key stays.");
    case "NOT_ADMINISTRATOR":
      return notAdministrator;
  }
}

function poolFailure(
  error: ModelPoolSaveError | ModelPoolRemoveError | { type: "POOL_NOT_FOUND" },
): ToolExecutionResult {
  switch (error.type) {
    case "NAME_TAKEN":
      return failure("Another model pool has that name.");
    case "MODEL_NOT_FOUND":
      return failure(
        "An entry names a model that its connection or supplier does not offer. Use list_model_connections.",
      );
    case "UNSUPPORTED_THINKING_LEVEL":
      return failure(
        "An entry uses a thinking level that its model does not support.",
      );
    case "POOL_NOT_FOUND":
      return failure("That model pool no longer exists.");
    case "POOL_IS_DEFAULT":
      return failure(
        "The default pool cannot be removed. Make another pool the default first.",
      );
    case "POOL_IN_USE":
      return failure(
        `${String(error.data.agents)} agents use this pool, archived ones included. Move them to another pool first.`,
      );
    case "NOT_ADMINISTRATOR":
      return notAdministrator;
  }
}
