import { call } from "@orpc/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  type EndpointModel,
  EndpointSaveInput,
  ModelConnectionRenameInput,
  ProviderKeySaveInput,
  SubscriptionSignInInput,
  type SubscriptionSignInEvent,
} from "@/definitions/modelConnection.defn";
import type { Cradle } from "@/server/cradle";
import { modelConnectionsRouter as router } from "@/server/endpoints/modelConnections.router";
import {
  type FakeEndpoint,
  startFakeEndpoint,
} from "@/server/testFakeEndpoint";
import { oversizedBody } from "@/server/testOversizedBody";
import { useTestDependencies } from "@/server/testUtils";

const model: EndpointModel = {
  id: "llama",
  name: "Llama",
  contextWindow: 32_768,
  maxTokens: 4096,
  images: false,
  reasoning: false,
};

describe("modelConnections router, endpoints", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  let endpoint: FakeEndpoint;
  let other: FakeEndpoint;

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

  const save = (
    input: Omit<EndpointSaveInput, "models"> & { models?: EndpointModel[] },
  ) => call(router.saveEndpoint, { models: [model], ...input }, context());

  const savedKeyHeaders = () =>
    endpoint.requests.map((request) => request.authorization);

  beforeEach(async () => {
    await nukeAppState();
    await getContainer().resolve("modelProviders").reload();
    endpoint = await startFakeEndpoint();
    other = await startFakeEndpoint();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await endpoint.close();
    await other.close();
  });

  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])("rejects capacity weight %s on every write input", (capacityWeight) => {
    expect(
      EndpointSaveInput.safeParse({
        name: "Endpoint",
        baseUrl: endpoint.baseUrl,
        models: [model],
        capacityWeight,
      }).success,
    ).toBe(false);
    expect(
      ProviderKeySaveInput.safeParse({
        name: "API",
        kind: "google",
        key: "synthetic-key",
        capacityWeight,
      }).success,
    ).toBe(false);
    expect(
      SubscriptionSignInInput.safeParse({
        mode: "create",
        kind: "anthropic",
        name: "OAuth",
        capacityWeight,
      }).success,
    ).toBe(false);
    expect(
      ModelConnectionRenameInput.safeParse({
        id: "conn-weight000000",
        name: "Details",
        capacityWeight,
      }).success,
    ).toBe(false);
  });

  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])(
    "rejects endpoint capacity %s at the API boundary",
    async (capacityWeight) => {
      await expect(
        save({ name: "Rejected", baseUrl: endpoint.baseUrl, capacityWeight }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(
        (await call(router.list, undefined, context())).connections,
      ).toEqual([]);
    },
  );

  it("persists decimal capacity through the API and preserves omitted edits", async () => {
    const created = await save({
      name: "Weighted",
      baseUrl: endpoint.baseUrl,
      capacityWeight: 1.75,
    });
    const connection = created.connections[0];
    if (connection === undefined) throw new Error("missing connection");
    expect(connection.capacityWeight).toBe(1.75);
    const edited = await save({
      id: connection.id,
      name: "Renamed",
      baseUrl: endpoint.baseUrl,
    });
    expect(edited.connections[0]?.capacityWeight).toBe(1.75);
    const details = await call(
      router.rename,
      { id: connection.id, name: "Details", capacityWeight: 2.25 },
      context(),
    );
    expect(details.connections[0]?.capacityWeight).toBe(2.25);
    const omitted = await call(
      router.rename,
      { id: connection.id, name: "Name only" },
      context(),
    );
    expect(omitted.connections[0]?.capacityWeight).toBe(2.25);
  });

  it("rejects provider catalog refresh for a manually configured endpoint", async () => {
    const saved = await save({ name: "Endpoint", baseUrl: endpoint.baseUrl });
    const connection = saved.connections[0];
    if (!connection) throw new Error("Missing endpoint");
    await expect(
      call(router.refreshCatalog, { id: connection.id }, context()),
    ).rejects.toMatchObject({ code: "CATALOG_REFRESH_UNSUPPORTED" });
    expect(endpoint.requests).toHaveLength(0);
  });

  it("saves an endpoint without a key and lists it", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: `${endpoint.baseUrl}/`,
    });

    expect(connections).toEqual([
      expect.objectContaining({
        kind: "endpoint",
        name: "Local",
        capacityWeight: 1,
        status: "noKey",
        endpoint: { baseUrl: endpoint.baseUrl, models: [model] },
      }),
    ]);
    const models = await getContainer().resolve("modelProviders").models();
    expect(models.getModel(connections[0]?.id ?? "", "llama")).toBeDefined();
  });

  it("never returns the key", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: endpoint.baseUrl,
      key: "secret-key-123",
    });
    const listed = await call(router.list, undefined, context());

    expect(connections[0]?.status).toBe("keyStored");
    expect(JSON.stringify(connections)).not.toContain("secret-key-123");
    expect(JSON.stringify(listed)).not.toContain("secret-key-123");
  });

  it("refuses a duplicate name, ignoring case", async () => {
    await save({ name: "Local", baseUrl: endpoint.baseUrl });

    await expect(
      save({ name: "local", baseUrl: endpoint.baseUrl }),
    ).rejects.toMatchObject({ code: "DUPLICATE_NAME" });
  });

  it("loads model ids with and without a key", async () => {
    const withoutKey = await call(
      router.listEndpointModels,
      { baseUrl: endpoint.baseUrl },
      context(),
    );
    const withKey = await call(
      router.listEndpointModels,
      { baseUrl: endpoint.baseUrl, key: "typed-key" },
      context(),
    );

    expect(withoutKey).toEqual({ ok: true, ids: ["llama", "qwen"] });
    expect(withKey).toEqual({ ok: true, ids: ["llama", "qwen"] });
    expect(savedKeyHeaders()).toEqual([undefined, "Bearer typed-key"]);
  });

  it("reports an oversized model list even if cancellation fails", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(oversizedBody(1024 * 1024))),
    );
    const result = await call(
      router.listEndpointModels,
      { baseUrl: endpoint.baseUrl },
      context(),
    );
    expect(result).toEqual({ ok: false, reason: "tooLarge", detail: null });
  });

  it("replaces malformed UTF-8 in an endpoint model list", async () => {
    const body = new TextEncoder().encode('{"data":[{"id":"model-?"}]}');
    body[body.indexOf(0x3f)] = 0xff;
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body)));
    const result = await call(
      router.listEndpointModels,
      { baseUrl: endpoint.baseUrl },
      context(),
    );
    expect(result).toEqual({ ok: true, ids: ["model-\ufffd"] });
  });

  it("does not follow a redirect when it loads models", async () => {
    const redirecting = await startFakeEndpoint({ redirectModels: true });
    try {
      const result = await call(
        router.listEndpointModels,
        { baseUrl: redirecting.baseUrl },
        context(),
      );

      expect(result).toMatchObject({ ok: false, reason: "unreachable" });
      expect(redirecting.requests.map((request) => request.path)).toEqual([
        "/v1/models",
      ]);
    } finally {
      await redirecting.close();
    }
  });

  it("sends the saved key only to the saved origin", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: endpoint.baseUrl,
      key: "saved-key",
    });
    const id = connections[0]?.id;

    await call(
      router.listEndpointModels,
      { id, baseUrl: endpoint.baseUrl },
      context(),
    );
    await call(
      router.listEndpointModels,
      { id, baseUrl: other.baseUrl },
      context(),
    );
    await call(
      router.testEndpoint,
      { id, baseUrl: other.baseUrl, models: [model] },
      context(),
    );

    expect(savedKeyHeaders()).toEqual(["Bearer saved-key"]);
    expect(other.requests.map((request) => request.authorization)).toEqual([
      undefined,
      "Bearer unused",
    ]);
  });

  it("removes the key when the endpoint moves to another origin", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: endpoint.baseUrl,
      key: "saved-key",
    });
    const id = connections[0]?.id;

    const moved = await save({ id, name: "Local", baseUrl: other.baseUrl });
    await save({ id, name: "Local", baseUrl: endpoint.baseUrl });
    const back = await call(router.list, undefined, context());

    expect(moved.connections[0]?.status).toBe("noKey");
    expect(back.connections[0]?.status).toBe("noKey");
  });

  it("keeps the key when only the path changes, and removes it on request", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: endpoint.baseUrl,
      key: "saved-key",
    });
    const id = connections[0]?.id;

    const samePath = await save({
      id,
      name: "Local",
      baseUrl: `${endpoint.baseUrl}/other`,
    });
    const cleared = await save({
      id,
      name: "Local",
      baseUrl: endpoint.baseUrl,
      clearKey: true,
    });

    expect(samePath.connections[0]?.status).toBe("keyStored");
    expect(cleared.connections[0]?.status).toBe("noKey");
  });

  it("tests the values in the dialog without saving them", async () => {
    const result = await call(
      router.testEndpoint,
      { baseUrl: endpoint.baseUrl, models: [model], key: "typed-key" },
      context(),
    );
    const listed = await call(router.list, undefined, context());

    expect(result).toMatchObject({ ok: true, model: "Llama" });
    expect(endpoint.requests).toEqual([
      expect.objectContaining({
        path: "/v1/chat/completions",
        authorization: "Bearer typed-key",
      }),
    ]);
    expect(listed.connections).toEqual([]);
  });

  it("reports a failed test without the key", async () => {
    await endpoint.close();

    const result = await call(
      router.testEndpoint,
      { baseUrl: endpoint.baseUrl, models: [model], key: "typed-key" },
      context(),
    );

    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect(JSON.stringify(result)).not.toContain("typed-key");
    endpoint = await startFakeEndpoint();
  });

  it("sends no key when the dialog removes the stored key", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: endpoint.baseUrl,
      key: "saved-key",
    });
    const id = connections[0]?.id;

    await call(
      router.listEndpointModels,
      { id, baseUrl: endpoint.baseUrl, clearKey: true },
      context(),
    );
    await call(
      router.testEndpoint,
      { id, baseUrl: endpoint.baseUrl, models: [model], clearKey: true },
      context(),
    );

    expect(savedKeyHeaders()).toEqual([undefined, "Bearer unused"]);
  });

  it("redacts the key from a failed test", async () => {
    const echoing = await startFakeEndpoint({ echoAuthorization: true });
    try {
      const result = await call(
        router.testEndpoint,
        { baseUrl: echoing.baseUrl, models: [model], key: "typed-key" },
        context(),
      );

      expect(result).toMatchObject({ ok: false, reason: "failed" });
      expect(JSON.stringify(result)).toContain("[redacted]");
      expect(JSON.stringify(result)).not.toContain("typed-key");
    } finally {
      await echoing.close();
    }
  });

  it("redacts the saved key from a failed test of a saved endpoint", async () => {
    const echoing = await startFakeEndpoint({ echoAuthorization: true });
    try {
      const { connections } = await save({
        name: "Echo",
        baseUrl: echoing.baseUrl,
        key: "saved-key",
      });
      const id = connections[0]?.id;
      if (id === undefined) throw new Error("not saved");

      const result = await call(router.test, { id }, context());

      expect(JSON.stringify(result)).toContain("[redacted]");
      expect(JSON.stringify(result)).not.toContain("saved-key");
    } finally {
      await echoing.close();
    }
  });

  it("removes an endpoint and its provider", async () => {
    const { connections } = await save({
      name: "Local",
      baseUrl: endpoint.baseUrl,
      key: "saved-key",
    });
    const id = connections[0]?.id;
    if (id === undefined) throw new Error("not saved");

    const after = await call(router.remove, { id }, context());

    expect(after.connections).toEqual([]);
    const models = await getContainer().resolve("modelProviders").models();
    expect(models.getProvider(id)).toBeUndefined();
    expect(await getContainer().resolve("modelCredentials").list()).toEqual([]);
  });
});

describe("modelConnections router, suppliers", () => {
  const { getContainer, nukeAppState } = useTestDependencies();

  const context = (user = "user-1") => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve({
                    user: { id: user },
                    session: { id: "session-1" },
                  }),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  beforeEach(async () => {
    await nukeAppState();
    await getContainer().resolve("modelProviders").reload();
  });

  it("saves a supplier key and never returns it", async () => {
    const { connections } = await call(
      router.saveProviderKey,
      { kind: "opencode-go", name: "Go", key: " go-sentinel " },
      context(),
    );

    expect(connections).toEqual([
      expect.objectContaining({
        kind: "opencode-go",
        status: "keyStored",
        credential: "apiKey",
      }),
    ]);
    expect(JSON.stringify(connections)).not.toContain("go-sentinel");
  });

  it("reports a failed replacement-key test without returning the key", async () => {
    const saved = await call(
      router.saveProviderKey,
      { kind: "kimi-coding", name: "Kimi", key: "working-key" },
      context(),
    );
    const id = saved.connections[0]?.id;
    if (id === undefined) throw new Error("not saved");
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response("Unauthorized", { status: 401 })),
    );
    try {
      await expect(
        call(
          router.saveProviderKey,
          { id, kind: "kimi-coding", name: "Kimi", key: "invalid-key" },
          context(),
        ),
      ).rejects.toMatchObject({ code: "KEY_TEST_FAILED", status: 400 });
      expect(await getContainer().resolve("modelCredentials").read(id)).toEqual(
        { type: "api_key", key: "working-key" },
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("validates supplier key input", async () => {
    await expect(
      call(router.saveProviderKey, { kind: "google", name: "G" }, context()),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      call(
        router.saveProviderKey,
        { kind: "openai" as "google", name: "G", key: "k" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      call(
        router.saveProviderKey,
        { kind: "endpoint" as "google", name: "G", key: "k" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("refuses sign-in for kinds without OAuth", async () => {
    await expect(
      call(
        router.signIn,
        { mode: "create", kind: "google" as "openai", name: "G" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("answers only the waiting prompt of the caller", async () => {
    const signIn = getContainer().resolve("subscriptionSignIn");
    signIn.oauthFor = () => ({
      name: "Fake",
      login: async (interaction) => {
        await interaction.prompt({ type: "manual_code", message: "Code" });
        return { type: "oauth", access: "a", refresh: "r", expires: 1 };
      },
      refresh: (credential) => Promise.resolve(credential),
      toAuth: () => Promise.resolve({}),
    });
    const controller = new AbortController();
    const events = signIn.run(
      "user-1",
      { mode: "create", kind: "anthropic", name: "A" },
      controller.signal,
    );
    const next = async (): Promise<SubscriptionSignInEvent | undefined> => {
      const result = await events.next();
      return result.done === true ? undefined : result.value;
    };
    const started = await next();
    const prompt = await next();
    if (started?.type !== "started" || prompt?.type !== "prompt") {
      throw new Error("no prompt");
    }

    await expect(
      call(
        router.answerSignIn,
        { flowId: started.flowId, promptId: prompt.promptId, value: "  " },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SIGN_IN_ANSWER_INVALID" });
    await expect(
      call(
        router.answerSignIn,
        { flowId: started.flowId, promptId: prompt.promptId, value: "x" },
        context("user-2"),
      ),
    ).rejects.toMatchObject({ code: "SIGN_IN_NOT_WAITING" });
    await call(
      router.answerSignIn,
      { flowId: started.flowId, promptId: prompt.promptId, value: "x" },
      context(),
    );
    await expect(
      call(
        router.answerSignIn,
        { flowId: started.flowId, promptId: prompt.promptId, value: "x" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SIGN_IN_NOT_WAITING" });
    controller.abort();
    await events.return(undefined);
  });
});
