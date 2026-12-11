import {
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context,
  createAssistantMessageEventStream,
  createModels,
  createProvider,
  type Credential,
  InMemoryCredentialStore,
  type Model,
  normalizeContext,
  type Provider,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  BuiltinConnectionKind,
  MODEL_CONNECTION_KINDS,
  type ModelConnectionId,
  OAuthConnectionKind,
} from "@/definitions/modelConnection.defn";
import { builtinConnectionProvider } from "@/server/models/builtinConnectionProvider";
import {
  BUILTIN_SUPPLIERS,
  oauthFor,
  pickTestModel,
} from "@/server/models/builtinSuppliers";
import { storedCredentialsOnly } from "@/server/models/connectionProviders";

const A: ModelConnectionId = "conn-aaaaaaaaaaaa";
const B: ModelConnectionId = "conn-bbbbbbbbbbbb";

type Captured = {
  url: string;
  path: string;
  headers: Headers;
  body: unknown;
};

function capture(): {
  requests: Captured[];
  fetch: typeof globalThis.fetch;
} {
  const requests: Captured[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    return request.text().then((text) => {
      requests.push({
        url: request.url,
        path: `${new URL(request.url).origin}${new URL(request.url).pathname}`,
        headers: request.headers,
        body: text === "" ? undefined : (JSON.parse(text) as unknown),
      });
      return new Response(JSON.stringify({ error: { message: "stop" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    });
  };
  return { requests, fetch };
}

async function setup(
  connections: {
    id: ModelConnectionId;
    kind: BuiltinConnectionKind;
    credential?: Credential;
  }[],
) {
  const credentials = new InMemoryCredentialStore();
  const models = createModels({
    credentials,
    authContext: storedCredentialsOnly,
  });
  for (const connection of connections) {
    models.setProvider(
      builtinConnectionProvider({
        id: connection.id,
        kind: connection.kind,
        name: connection.id,
      }),
    );
    const credential = connection.credential;
    if (credential !== undefined) {
      await credentials.modify(connection.id, () =>
        Promise.resolve(credential),
      );
    }
  }
  return models;
}

const context: Context = {
  messages: [{ role: "user", content: "Hello", timestamp: 1 }],
};

function key(value: string): Credential {
  return { type: "api_key", key: value };
}

function model(
  models: Awaited<ReturnType<typeof setup>>,
  id: ModelConnectionId,
  modelId: string,
): Model<Api> {
  const found = models.getModel(id, modelId);
  if (found === undefined) throw new Error(`no ${modelId}`);
  return found;
}

describe("built-in suppliers", () => {
  it.each(BuiltinConnectionKind.options)(
    "%s exposes the SDK catalog under the connection id",
    (kind) => {
      const supplier = BUILTIN_SUPPLIERS[kind];
      const native = supplier.factory();
      expect(native.id).toBe(supplier.nativeId);
      const provider = builtinConnectionProvider({ id: A, kind, name: "A" });
      const catalog = provider.getModels();
      expect(catalog.length).toBeGreaterThan(0);
      expect(catalog.every((entry) => entry.provider === A)).toBe(true);
      expect(catalog.map((entry) => entry.id)).toEqual(
        native.getModels().map((entry) => entry.id),
      );
      const methods: readonly string[] =
        MODEL_CONNECTION_KINDS[kind].authMethods;
      expect(provider.auth.apiKey !== undefined).toBe(
        methods.includes("apiKey"),
      );
      expect(provider.auth.oauth !== undefined).toBe(methods.includes("oauth"));
      expect(provider.auth.apiKey ?? {}).not.toHaveProperty("login");
      expect(pickTestModel(catalog, supplier.testModels)).toBeDefined();
    },
  );

  it.each(OAuthConnectionKind.options)("%s has an OAuth sign-in", (kind) => {
    expect(oauthFor(kind)).toHaveProperty("login");
  });

  it("offers only API keys for Anthropic API connections", () => {
    const provider = builtinConnectionProvider({
      id: A,
      kind: "anthropic-api",
      name: "A",
    });
    expect(provider.auth.oauth).toBeUndefined();
    expect(pickTestModel(provider.getModels(), ["claude-haiku-5-5"])?.id).toBe(
      "claude-haiku-5-5",
    );
  });

  it("does not use ambient keys", async () => {
    const models = await setup([{ id: A, kind: "google" }]);
    expect(await models.checkAuth(A)).toBeUndefined();
  });
});

describe("builtinConnectionProvider requests", () => {
  it("sends each account's key to the native Anthropic Messages API", async () => {
    const models = await setup([
      { id: A, kind: "anthropic-api", credential: key("sk-ant-api-a") },
      { id: B, kind: "anthropic-api", credential: key("sk-ant-api-b") },
    ]);
    const { requests, fetch } = capture();

    const a = await models.completeSimple(
      model(models, A, "claude-haiku-5-5"),
      context,
      { fetch, maxRetries: 0 },
    );
    await models.completeSimple(model(models, B, "claude-haiku-5-5"), context, {
      fetch,
      maxRetries: 0,
    });

    expect(requests.map((request) => request.path)).toEqual([
      "https://api.anthropic.com/v1/messages",
      "https://api.anthropic.com/v1/messages",
    ]);
    expect(requests.map((request) => request.headers.get("x-api-key"))).toEqual(
      ["sk-ant-api-a", "sk-ant-api-b"],
    );
    expect(a).toMatchObject({ provider: A, stopReason: "error" });
  });

  it("sends Gemini requests to the native Google Generative AI API", async () => {
    const models = await setup([
      { id: A, kind: "google", credential: key("gemini-key") },
    ]);
    const { requests, fetch } = capture();
    vi.stubGlobal("fetch", fetch);

    await models.completeSimple(
      model(models, A, "gemini-2.5-flash-lite"),
      context,
      { maxRetries: 0 },
    );
    vi.unstubAllGlobals();

    expect(requests[0]?.url).toMatch(
      /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash-lite:streamGenerateContent/,
    );
    expect(requests[0]?.headers.get("x-goog-api-key")).toBe("gemini-key");
  });

  it("sends ChatGPT tokens to the OpenAI Responses API", async () => {
    const models = await setup([
      {
        id: A,
        kind: "openai",
        credential: {
          type: "oauth",
          access: "chatgpt-access",
          refresh: "r",
          expires: Date.now() + 3_600_000,
          clientId: "client",
        },
      },
    ]);
    const { requests, fetch } = capture();

    await models.completeSimple(model(models, A, "gpt-5.4-mini"), context, {
      fetch,
      maxRetries: 0,
    });

    expect(requests[0]?.path).toBe("https://api.openai.com/v1/responses");
    expect(requests[0]?.headers.get("authorization")).toBe(
      "Bearer chatgpt-access",
    );
  });

  it("sends Codex subscription calls to the Codex Responses API", async () => {
    const claim = Buffer.from(
      JSON.stringify({
        "https://api.openai.com/auth": { chatgpt_account_id: "codex-account" },
      }),
    ).toString("base64url");
    const access = `e30.${claim}.signature`;
    const models = await setup([
      {
        id: A,
        kind: "openai-codex",
        credential: {
          type: "oauth",
          access,
          refresh: "r",
          expires: Date.now() + 3_600_000,
        },
      },
    ]);
    const requests: Request[] = [];
    const fetch: typeof globalThis.fetch = (input, init) => {
      requests.push(new Request(input, init));
      return Promise.resolve(
        Response.json({ error: { message: "stop" } }, { status: 400 }),
      );
    };
    const codex = model(models, A, "gpt-6.2-sol");
    await models.completeSimple(codex, context, {
      fetch,
      transport: "sse",
      maxRetries: 0,
    });

    expect(codex.api).toBe("openai-codex-responses");
    expect(requests[0]?.url).toBe(
      "https://chatgpt.com/backend-api/codex/responses",
    );
    expect(requests[0]?.headers.get("authorization")).toBe(`Bearer ${access}`);
    expect(requests[0]?.headers.get("chatgpt-account-id")).toBe(
      "codex-account",
    );
  });

  it("routes each Copilot account to its own endpoint and models", async () => {
    const copilot = (access: string, extra: Record<string, unknown>) =>
      ({
        type: "oauth",
        access,
        refresh: "r",
        expires: Date.now() + 3_600_000,
        ...extra,
      }) as Credential;
    const models = await setup([
      {
        id: A,
        kind: "github-copilot",
        credential: copilot("copilot-a", {
          availableModelIds: ["claude-haiku-4.5", "gpt-5.4-nano"],
        }),
      },
      {
        id: B,
        kind: "github-copilot",
        credential: copilot("copilot-b", {
          enterpriseUrl: "company.ghe.com",
          availableModelIds: ["gpt-5.4-nano"],
        }),
      },
    ]);
    const { requests, fetch } = capture();

    await models.completeSimple(model(models, A, "claude-haiku-4.5"), context, {
      fetch,
      maxRetries: 0,
    });
    await models.completeSimple(model(models, B, "gpt-5.4-nano"), context, {
      fetch,
      maxRetries: 0,
    });

    expect(requests[0]?.path).toBe(
      "https://api.individual.githubcopilot.com/v1/messages",
    );
    expect(requests[1]?.path).toBe(
      "https://copilot-api.company.ghe.com/responses",
    );
    expect(
      requests.map((request) => request.headers.get("authorization")),
    ).toEqual(["Bearer copilot-a", "Bearer copilot-b"]);
    expect((await models.getAvailable(B)).map((entry) => entry.id)).toEqual([
      "gpt-5.4-nano",
    ]);
  });

  it("sends MiniMax requests to its Anthropic-compatible API", async () => {
    const models = await setup([
      { id: A, kind: "minimax", credential: key("minimax-key") },
    ]);
    const { requests, fetch } = capture();

    await models.completeSimple(
      model(models, A, "MiniMax-M3.1-Flash"),
      context,
      { fetch, maxRetries: 0 },
    );

    expect(requests[0]?.path).toBe(
      "https://api.minimax.io/anthropic/v1/messages",
    );
  });

  it("keeps the OpenCode Go session header", async () => {
    const models = await setup([
      { id: A, kind: "opencode-go", credential: key("opencode-key") },
    ]);
    const { requests, fetch } = capture();

    await models.completeSimple(model(models, A, "glm-5.3-flash"), context, {
      fetch,
      maxRetries: 0,
      sessionId: "session-1",
    });

    expect(requests[0]?.headers.get("x-opencode-session")).toBe("session-1");
    expect(requests[0]?.headers.get("authorization")).toBe(
      "Bearer opencode-key",
    );
  });
});

describe("builtinConnectionProvider identity", () => {
  it("returns an error stream when the native provider throws", async () => {
    const native = BUILTIN_SUPPLIERS.zai.factory();
    const provider = builtinConnectionProvider(
      { id: A, kind: "zai", name: "A" },
      {
        ...native,
        streamSimple: () => {
          throw new Error("no auth");
        },
      },
    );
    const [first] = provider.getModels();
    if (first === undefined) throw new Error("no model");

    const result = await provider
      .streamSimple(first, normalizeContext(context))
      .result();

    expect(result).toMatchObject({
      provider: A,
      stopReason: "error",
      errorMessage: "no auth",
    });
  });

  function nativeEcho(seen: {
    model?: Model<Api>;
    context?: TranscriptContext;
  }): Provider {
    const stream = (
      streamModel: Model<Api>,
      transcript: TranscriptContext,
    ): AssistantMessageEventStream => {
      seen.model = streamModel;
      seen.context = transcript;
      const out = createAssistantMessageEventStream();
      const message: AssistantMessage = {
        role: "assistant",
        content: [{ type: "text", text: "hi" }],
        api: streamModel.api,
        provider: streamModel.provider,
        model: streamModel.id,
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.now(),
      };
      out.push({ type: "start", partial: message });
      out.push({ type: "done", reason: "stop", message });
      return out;
    };
    return createProvider({
      id: "openai",
      name: "OpenAI",
      auth: {
        apiKey: {
          name: "key",
          resolve: ({ credential }) =>
            Promise.resolve(
              credential?.key
                ? { auth: { apiKey: credential.key } }
                : undefined,
            ),
        },
      },
      models: [
        {
          id: "echo",
          name: "Echo",
          api: "openai-responses",
          provider: "openai",
          baseUrl: "https://example.test",
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 1000,
          maxTokens: 100,
        },
      ],
      api: { stream, streamSimple: stream },
    });
  }

  it("dispatches with the native identity and returns the connection identity", async () => {
    const seen: { model?: Model<Api>; context?: TranscriptContext } = {};
    const credentials = new InMemoryCredentialStore();
    await credentials.modify(A, () => Promise.resolve(key("k")));
    const models = createModels({
      credentials,
      authContext: storedCredentialsOnly,
    });
    models.setProvider(
      builtinConnectionProvider(
        { id: A, kind: "zai", name: "A" },
        nativeEcho(seen),
      ),
    );
    const previous = (provider: string): AssistantMessage => ({
      role: "assistant",
      content: [{ type: "text", text: "before" }],
      api: "openai-responses",
      provider,
      model: "echo",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp: 1,
    });

    const events: string[] = [];
    const stream = models.stream(model(models, A, "echo"), {
      messages: [
        { role: "user", content: "a", timestamp: 1 },
        previous(A),
        previous(B),
        { role: "user", content: "b", timestamp: 2 },
      ],
    });
    for await (const event of stream) {
      events.push(
        event.type === "done"
          ? event.message.provider
          : event.type === "error"
            ? event.error.provider
            : event.partial.provider,
      );
    }
    const result = await stream.result();

    expect(result.errorMessage).toBeUndefined();
    expect(seen.model?.provider).toBe("openai");
    expect(
      seen.context?.messages
        .filter((message) => message.role === "assistant")
        .map((message) => message.provider),
    ).toEqual(["openai", B]);
    expect(events).toEqual([A, A]);
    expect(result.provider).toBe(A);
  });
});
