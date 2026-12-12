import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import type { Api, Context, Model, Models } from "@earendil-works/pi-ai";
import { asValue } from "awilix";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  CONNECTIONS_PER_KIND_MAX,
  type EndpointModel,
  type ModelConnectionId,
  type ProviderKeySaveInput,
} from "@/definitions/modelConnection.defn";
import {
  modelConnectionTable,
  modelCredentialTable,
} from "@/server/database/models.schema";
import { createFakeClaude } from "@/server/testFakeClaude";
import { useTestDependencies } from "@/server/testUtils";

const WORK: ModelConnectionId = "conn-work00000000";
const HOME: ModelConnectionId = "conn-home00000000";
const LOCAL: ModelConnectionId = "conn-local0000000";

const endpointModel: EndpointModel = {
  id: "llama",
  name: "Llama",
  contextWindow: 32_768,
  maxTokens: 4096,
  images: false,
  reasoning: false,
};

describe("ModelProvidersService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const service = () => getContainer().resolve("modelProviders");
  const database = () => getContainer().resolve("database");
  const credentials = () => getContainer().resolve("modelCredentials");
  const claude = createFakeClaude();

  beforeAll(() => {
    getContainer().register({ claudeCommand: asValue(claude.command) });
  });

  async function signIn(id: ModelConnectionId, access: string) {
    await credentials().put(database(), id, {
      type: "oauth",
      access,
      refresh: "refresh",
      expires: Date.now() + 3_600_000,
    });
  }

  beforeEach(async () => {
    await nukeAppState();
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: WORK, kind: "anthropic", name: "Work" },
        { id: HOME, kind: "anthropic", name: "Home" },
        {
          id: LOCAL,
          kind: "endpoint",
          name: "Local",
          baseUrl: "http://127.0.0.1:9/v1",
          models: [endpointModel],
        },
      ]);
    await signIn(WORK, "sk-ant-oat01-work");
    await signIn(HOME, "sk-ant-oat01-home");
    await service().reload();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env["SERVER_SECRET_FOR_TEST"];
    delete process.env["ANTHROPIC_API_KEY"];
    delete process.env["ANTHROPIC_AUTH_TOKEN"];
    delete process.env["ANTHROPIC_OAUTH_TOKEN"];
    delete process.env["CLAUDE_CODE_OAUTH_TOKEN"];
    delete process.env["OPENAI_API_KEY"];
  });

  it("saves decimal endpoint capacity and preserves it on omitted edits", async () => {
    const created = await service().saveEndpoint({
      name: "Weighted endpoint",
      baseUrl: "http://127.0.0.1:9/v1",
      models: [endpointModel],
      capacityWeight: 2.5,
    });
    if (created.isErr()) throw new Error(created.error.type);
    const connection = created.value.connections.find(
      (row) => row.name === "Weighted endpoint",
    );
    if (connection === undefined) throw new Error("missing connection");
    expect(connection.capacityWeight).toBe(2.5);
    const edited = await service().saveEndpoint({
      id: connection.id,
      name: "Renamed endpoint",
      baseUrl: "http://127.0.0.1:9/v1",
      models: [endpointModel],
    });
    if (edited.isErr()) throw new Error(edited.error.type);
    expect(
      edited.value.connections.find((row) => row.id === connection.id)
        ?.capacityWeight,
    ).toBe(2.5);
    const renamed = await service().rename({
      id: connection.id,
      name: "Details",
      capacityWeight: 0.75,
    });
    if (renamed.isErr()) throw new Error(renamed.error.type);
    expect(
      renamed.value.connections.find((row) => row.id === connection.id)
        ?.capacityWeight,
    ).toBe(0.75);
    await service().rename({ id: connection.id, name: "Name only" });
    expect(
      (await service().list()).connections.find(
        (row) => row.id === connection.id,
      )?.capacityWeight,
    ).toBe(0.75);
  });

  it("defaults provider capacity to one and preserves decimal capacity without replacing its key", async () => {
    const created = await service().saveProviderKey({
      kind: "google",
      name: "Weighted API",
      key: "synthetic-key",
    });
    if (created.isErr()) throw new Error(created.error.type);
    const connection = created.value.connections.find(
      (row) => row.name === "Weighted API",
    );
    if (connection === undefined) throw new Error("missing connection");
    expect(connection.capacityWeight).toBe(1);
    await service().saveProviderKey({
      id: connection.id,
      kind: "google",
      name: "Weighted API",
      capacityWeight: 3.25,
    });
    await service().saveProviderKey({
      id: connection.id,
      kind: "google",
      name: "Edited API",
    });
    expect(
      (await service().list()).connections.find(
        (row) => row.id === connection.id,
      )?.capacityWeight,
    ).toBe(3.25);
    expect(await credentials().read(connection.id)).toEqual({
      type: "api_key",
      key: "synthetic-key",
    });
  });

  it("registers one provider per connection and nothing else", async () => {
    const models = await service().models();

    expect(models.getProviders().map((provider) => provider.id)).toEqual(
      expect.arrayContaining([WORK, HOME, LOCAL]),
    );
    expect(models.getProviders()).toHaveLength(3);
    expect(models.getModel(WORK, "claude-haiku-5-5")?.provider).toBe(WORK);
    expect(models.getModel(LOCAL, "llama")?.provider).toBe(LOCAL);
  });

  it("runs claude with the token and config folder of each connection", async () => {
    process.env["SERVER_SECRET_FOR_TEST"] = "do-not-pass";
    const models = await service().models();
    const before = claude.calls().length;

    await ask(models, model(models, WORK), "Hi");
    await ask(models, model(models, HOME), "Hi");

    const [work, home] = claude.calls().slice(before);
    const dataDir = getContainer().resolve("dataDir");
    expect(work?.env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("sk-ant-oat01-work");
    expect(work?.env["CLAUDE_CONFIG_DIR"]).toBe(join(dataDir, "claude", WORK));
    expect(work?.env["CLAUDE_CODE_ENTRYPOINT"]).toBe("pi-agent");
    expect(home?.env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("sk-ant-oat01-home");
    expect(home?.env["CLAUDE_CONFIG_DIR"]).toMatch(
      /\/claude\/conn-home00000000$/,
    );
    expect(work?.env).not.toHaveProperty("SERVER_SECRET_FOR_TEST");
    expect(work?.env).not.toHaveProperty("DATABASE_URL");
    expect(work?.cwd).toBe(join(dataDir, "claude", WORK, "workspace"));
    const args = work?.args ?? [];
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
  });

  it("returns a tool call to the agent and reports usage", async () => {
    const models = await service().models();
    const target = model(models, WORK);
    const context: Context = {
      systemPrompt: "You are a test agent.",
      tools: [
        {
          name: "get_weather",
          description: "Get the weather.",
          parameters: {
            type: "object",
            properties: { city: { type: "string" } },
            required: ["city"],
          },
        },
      ],
      messages: [{ role: "user", content: "call-tool", timestamp: Date.now() }],
    };

    const first = await models.completeSimple(target, context, {
      maxRetries: 0,
    });
    const call = first.content.find((block) => block.type === "toolCall");
    if (call?.type !== "toolCall") throw new Error(JSON.stringify(first));
    context.messages.push(first, {
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      content: [{ type: "text", text: "Sunny." }],
      isError: false,
      timestamp: Date.now(),
    });
    const second = await models.completeSimple(target, context, {
      maxRetries: 0,
    });

    expect(first.stopReason).toBe("toolUse");
    expect(call).toMatchObject({
      name: "get_weather",
      arguments: { city: "Sydney" },
    });
    expect(second.content).toEqual([
      { type: "text", text: "Sunny in Sydney." },
    ]);
    expect(second.usage).toMatchObject({
      input: 5,
      output: 2,
      cacheRead: 700,
      cacheWrite: 70,
    });
    expect(claude.calls().at(-1)?.systemPrompt).toBe("You are a test agent.");
  });

  it("uses the lowest adaptive effort when thinking is off on a model that cannot turn it off", async () => {
    const models = await service().models();
    const sonnet = models.getModel(WORK, "claude-sonnet-5-5");
    if (sonnet === undefined) throw new Error("no Sonnet");

    await ask(models, sonnet, "Hi");

    expect(claude.calls().at(-1)?.extraBody).toMatchObject({
      thinking: { type: "adaptive" },
      output_config: { effort: "low" },
    });
  });

  it("turns thinking off on a model that can", async () => {
    const models = await service().models();
    const haiku = models.getModel(WORK, "claude-haiku-5-5");
    if (haiku === undefined) throw new Error("no Haiku");

    await ask(models, haiku, "Hi");

    expect(claude.calls().at(-1)?.extraBody["thinking"]).toEqual({
      type: "disabled",
    });
  });

  it("fails a turn that Claude Code bills to usage credits", async () => {
    const overage = createFakeClaude({ overage: true });
    getContainer().register({ claudeCommand: asValue(overage.command) });
    try {
      await service().reload();
      const models = await service().models();

      const message = await models.completeSimple(
        model(models, WORK),
        { messages: [{ role: "user", content: "Hi", timestamp: Date.now() }] },
        { maxRetries: 0 },
      );

      expect(message.stopReason).toBe("error");
      expect(message.errorMessage).toMatch(/usage credits/);
    } finally {
      getContainer().register({ claudeCommand: asValue(claude.command) });
      await service().reload();
    }
  });

  it("ignores provider environment variables", async () => {
    for (const name of [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_OAUTH_TOKEN",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "OPENAI_API_KEY",
    ]) {
      process.env[name] = `env-${name}`;
    }
    await credentials().delete(WORK);
    const models = await service().models();

    expect(await models.getAuth(model(models, WORK))).toBeUndefined();
    expect(models.getProvider("anthropic")).toBeUndefined();
    expect(models.getProvider("openai")).toBeUndefined();
    expect(await authorization(models, model(models, LOCAL))).toBe(
      "Bearer unused",
    );
    const before = claude.calls().length;
    await ask(models, model(models, HOME), "Hi");
    expect(claude.calls()[before]?.env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe(
      "sk-ant-oat01-home",
    );
  });

  it("sends the placeholder key to an endpoint without a key", async () => {
    const models = await service().models();

    expect(await authorization(models, model(models, LOCAL))).toBe(
      "Bearer unused",
    );
  });

  it("deletes the config folder of a removed connection", async () => {
    const models = await service().models();
    await ask(models, model(models, WORK), "Hi");
    const folder = join(getContainer().resolve("dataDir"), "claude", WORK);
    expect(existsSync(folder)).toBe(true);

    (await service().remove(WORK))._unsafeUnwrap();

    expect(existsSync(folder)).toBe(false);
  });

  it("removes the provider of a deleted connection", async () => {
    await nukeAppState();
    await service().reload();

    expect((await service().models()).getProviders()).toEqual([]);
  });

  it("tests a subscription through claude with a Haiku model", async () => {
    const result = (await service().test(WORK))._unsafeUnwrap();

    const call = claude.calls().at(-1);
    expect(result).toMatchObject({ ok: true });
    expect(call?.args[call.args.indexOf("--model") + 1]).toBe("haiku");
    expect(call?.env["CLAUDE_CODE_OAUTH_TOKEN"]).toBe("sk-ant-oat01-work");
  });

  it("reports whether claude is installed", async () => {
    expect((await service().list()).claudeCode).toEqual({
      found: true,
      version: "9.9.9",
    });
  });

  it("lists connections with their status and models", async () => {
    await credentials().delete(HOME);

    const { connections: list } = await service().list();

    expect(
      list.map(({ id, kind, name, status }) => ({ id, kind, name, status })),
    ).toEqual(
      expect.arrayContaining([
        { id: WORK, kind: "anthropic", name: "Work", status: "signedIn" },
        {
          id: HOME,
          kind: "anthropic",
          name: "Home",
          status: "authenticationRequired",
        },
        { id: LOCAL, kind: "endpoint", name: "Local", status: "noKey" },
      ]),
    );
    const local = list.find((item) => item.id === LOCAL);
    expect(local?.endpoint).toEqual({
      baseUrl: "http://127.0.0.1:9/v1",
      models: [endpointModel],
    });
    expect(local?.models).toEqual([
      { id: "llama", name: "Llama", thinkingLevels: ["off"] },
    ]);
  });
});

describe("ModelProvidersService with built-in suppliers", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const service = () => getContainer().resolve("modelProviders");
  const database = () => getContainer().resolve("database");
  const credentials = () => getContainer().resolve("modelCredentials");

  beforeEach(async () => {
    await nukeAppState();
    await service().reload();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function save(input: ProviderKeySaveInput) {
    return (await service().saveProviderKey(input))._unsafeUnwrap();
  }

  function only(list: Awaited<ReturnType<typeof save>>) {
    const [connection] = list.connections;
    if (connection === undefined) throw new Error("no connection");
    return connection;
  }

  it("saves a named key, lists its catalog and never returns the key", async () => {
    const list = await save({
      kind: "google",
      name: "Gemini",
      key: "gemini-sentinel-key",
    });

    const connection = only(list);
    expect(connection).toMatchObject({
      kind: "google",
      name: "Gemini",
      status: "keyStored",
      credential: "apiKey",
      endpoint: null,
    });
    expect(connection.models.map((model) => model.id)).toContain(
      "gemini-2.5-flash-lite",
    );
    expect(JSON.stringify(list)).not.toContain("gemini-sentinel-key");
    expect(await credentials().read(connection.id)).toEqual({
      type: "api_key",
      key: "gemini-sentinel-key",
    });
  });

  it("keeps the key when an edit has none and refuses a change of kind", async () => {
    const { id } = only(await save({ kind: "zai", name: "Z", key: "zai-key" }));

    expect(only(await save({ id, kind: "zai", name: "Zed" })).name).toBe("Zed");
    expect(await credentials().read(id)).toEqual({
      type: "api_key",
      key: "zai-key",
    });

    const moved = await service().saveProviderKey({
      id,
      kind: "zai-coding-cn",
      name: "Zed",
      key: "other",
    });
    expect(moved._unsafeUnwrapErr()).toEqual({ type: "CONNECTION_NOT_FOUND" });
  });

  it("refuses duplicate names across kinds", async () => {
    await save({ kind: "minimax", name: "Plan", key: "a" });

    const result = await service().saveProviderKey({
      kind: "minimax-cn",
      name: "PLAN",
      key: "b",
    });

    expect(result._unsafeUnwrapErr()).toEqual({ type: "DUPLICATE_NAME" });
  });

  it("enforces the per-kind limit under concurrent creates", async () => {
    const results = await Promise.all(
      Array.from({ length: CONNECTIONS_PER_KIND_MAX + 5 }, (_, index) =>
        service().saveProviderKey({
          kind: "xiaomi-token-plan-sgp",
          name: `Xiaomi ${index}`,
          key: `key-${index}`,
        }),
      ),
    );

    expect(results.filter((result) => result.isOk())).toHaveLength(
      CONNECTIONS_PER_KIND_MAX,
    );
    expect(
      results
        .filter((result) => result.isErr())
        .map((result) => result._unsafeUnwrapErr()),
    ).toEqual(Array(5).fill({ type: "TOO_MANY_CONNECTIONS" }));
  });

  it("replaces a Kimi sign-in with a coding-plan key", async () => {
    const id: ModelConnectionId = "conn-kimi00000000";
    await database()
      .insert(modelConnectionTable)
      .values({ id, kind: "kimi-coding", name: "Kimi" });
    await credentials().put(database(), id, {
      type: "oauth",
      access: "kimi-access",
      refresh: "kimi-refresh",
      expires: Date.now() + 3_600_000,
    });
    await service().reload();
    expect(only(await service().list())).toMatchObject({
      status: "signedIn",
      credential: "oauth",
    });

    const fetch = vi.fn(() =>
      Promise.resolve(
        new Response(
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content: "OK" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        ),
      ),
    );
    vi.stubGlobal("fetch", fetch);
    const saved = only(
      await save({ id, kind: "kimi-coding", name: "Kimi", key: "kimi-key" }),
    );
    expect(fetch).toHaveBeenCalledOnce();

    expect(saved).toMatchObject({ status: "keyStored", credential: "apiKey" });
  });

  it("keeps a working Kimi sign-in when the replacement key fails", async () => {
    const id: ModelConnectionId = "conn-kimi00000000";
    await database()
      .insert(modelConnectionTable)
      .values({ id, kind: "kimi-coding", name: "Kimi" });
    const original = {
      type: "oauth",
      access: "kimi-access",
      refresh: "kimi-refresh",
      expires: Date.now() + 3_600_000,
    } as const;
    await credentials().put(database(), id, original);
    await service().reload();
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { message: "invalid mistyped-key" } }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const result = await service().saveProviderKey({
      id,
      kind: "kimi-coding",
      name: "Changed",
      key: "mistyped-key",
    });

    expect(result._unsafeUnwrapErr()).toEqual({ type: "KEY_TEST_FAILED" });
    expect(await credentials().read(id)).toEqual(original);
    expect(only(await service().list())).toMatchObject({
      name: "Kimi",
      status: "signedIn",
      credential: "oauth",
    });
    expect(JSON.stringify(result)).not.toContain("mistyped-key");
  });

  it("retains the auth method when stored credentials cannot be decrypted", async () => {
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: "conn-kimioauth000", kind: "kimi-coding", name: "Kimi sign-in" },
        { id: "conn-kimikey00000", kind: "kimi-coding", name: "Kimi key" },
      ]);
    await database()
      .insert(modelCredentialTable)
      .values([
        {
          connectionId: "conn-kimioauth000",
          type: "oauth",
          secret: "unreadable",
        },
        {
          connectionId: "conn-kimikey00000",
          type: "api_key",
          secret: "unreadable",
        },
      ]);
    await service().reload();

    expect((await service().list()).connections).toEqual([
      expect.objectContaining({
        name: "Kimi sign-in",
        status: "credentialUnreadable",
        credential: "oauth",
      }),
      expect.objectContaining({
        name: "Kimi key",
        status: "credentialUnreadable",
        credential: "apiKey",
      }),
    ]);
  });

  it("reports missing and incompatible credentials", async () => {
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: "conn-copilot00000", kind: "github-copilot", name: "Copilot" },
        { id: "conn-openai000000", kind: "openai", name: "ChatGPT" },
      ]);
    await credentials().put(database(), "conn-openai000000", {
      type: "api_key",
      key: "sk-not-allowed",
    });
    await service().reload();

    const { connections } = await service().list();

    expect(
      connections.map(({ name, status, credential }) => ({
        name,
        status,
        credential,
      })),
    ).toEqual([
      {
        name: "Copilot",
        status: "authenticationRequired",
        credential: null,
      },
      { name: "ChatGPT", status: "credentialUnreadable", credential: "apiKey" },
    ]);
  });

  it("skips connections of unknown kinds", async () => {
    await database()
      .insert(modelConnectionTable)
      .values({
        id: "conn-future000000",
        kind: "future" as "endpoint",
        name: "Future",
      });
    await service().reload();

    expect((await service().list()).connections).toEqual([]);
    expect((await service().models()).getProviders()).toEqual([]);
    expect(
      (await service().test("conn-future000000"))._unsafeUnwrapErr(),
    ).toEqual({ type: "CONNECTION_NOT_FOUND" });
  });

  it("keeps Anthropic subscription and API-key connections apart", async () => {
    await database()
      .insert(modelConnectionTable)
      .values({ id: "conn-sub000000000", kind: "anthropic", name: "Sub" });
    const api = (
      await save({ kind: "anthropic-api", name: "API", key: "sk-ant-api-key" })
    ).connections.find((connection) => connection.name === "API");
    if (api === undefined) throw new Error("not saved");
    const folder = join(getContainer().resolve("dataDir"), "claude", api.id);
    mkdirSync(folder, { recursive: true });

    const models = await service().models();
    expect(models.getProvider(api.id)?.auth.oauth).toBeUndefined();
    expect(
      models.getProvider("conn-sub000000000")?.auth.apiKey,
    ).toBeUndefined();
    expect(models.getModel(api.id, "claude-haiku-5-5")?.api).toBe(
      "anthropic-messages",
    );

    (await service().remove(api.id))._unsafeUnwrap();

    expect(existsSync(folder)).toBe(true);
    expect(await credentials().read(api.id)).toBeUndefined();
  });

  it("tests a key connection with a lightweight model and redacts the key", async () => {
    const { id } = only(
      await save({ kind: "google", name: "Gemini", key: "gemini-sentinel" }),
    );
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(
          JSON.stringify({ error: { message: "bad key gemini-sentinel" } }),
          { status: 400, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    const result = (await service().test(id))._unsafeUnwrap();

    expect(result).toMatchObject({ ok: false, reason: "failed" });
    expect(result.model).toBe(
      (await service().models()).getModel(id, "gemini-flash-lite-latest")?.name,
    );
    expect(JSON.stringify(result)).not.toContain("gemini-sentinel");
  });

  it("waits for a running refresh before it removes a connection", async () => {
    const id: ModelConnectionId = "conn-copilot00000";
    await database()
      .insert(modelConnectionTable)
      .values({ id, kind: "github-copilot", name: "Copilot" });
    await credentials().put(database(), id, {
      type: "oauth",
      access: "old",
      refresh: "old",
      expires: 0,
    });
    let entered = () => {};
    const inside = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const refresh = credentials().modify(id, async () => {
      entered();
      await gate;
      return {
        type: "oauth",
        access: "rotated",
        refresh: "rotated",
        expires: Date.now() + 3_600_000,
      };
    });
    await inside;

    const removing = service().remove(id);
    await new Promise((resolve) => setTimeout(resolve, 50));
    release();

    await refresh;
    (await removing)._unsafeUnwrap();
    expect(await credentials().read(id)).toBeUndefined();
    expect(await database().select().from(modelConnectionTable)).toEqual([]);
  });

  it("does not write a refresh that finishes after removal", async () => {
    const id: ModelConnectionId = "conn-copilot00000";
    await database()
      .insert(modelConnectionTable)
      .values({ id, kind: "github-copilot", name: "Copilot" });
    (await service().remove(id))._unsafeUnwrap();

    await expect(
      credentials().modify(id, () =>
        Promise.resolve({
          type: "oauth",
          access: "late",
          refresh: "late",
          expires: Date.now() + 3_600_000,
        }),
      ),
    ).rejects.toThrow();
    expect(await credentials().read(id)).toBeUndefined();
  });
});

async function ask(models: Models, target: Model<Api>, text: string) {
  const message = await models.completeSimple(
    target,
    { messages: [{ role: "user", content: text, timestamp: Date.now() }] },
    { maxRetries: 0 },
  );
  if (message.stopReason === "error") throw new Error(message.errorMessage);
  return message;
}

function model(models: Models, id: ModelConnectionId): Model<Api> {
  const [first] = models.getModels(id);
  if (first === undefined) throw new Error(`no model for ${id}`);
  return first;
}

async function authorization(
  models: Models,
  target: Model<Api>,
): Promise<string | null> {
  let header: string | null = null;
  await models
    .completeSimple(
      target,
      { messages: [{ role: "user", content: "Hi", timestamp: Date.now() }] },
      {
        maxRetries: 0,
        fetch: (input, init) => {
          header = new Request(input, init).headers.get("authorization");
          return Promise.resolve(new Response("{}", { status: 400 }));
        },
      },
    )
    .catch(() => undefined);
  return header;
}
