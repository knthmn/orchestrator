import { existsSync } from "node:fs";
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

import type {
  EndpointModel,
  ModelConnectionId,
} from "@/definitions/modelConnection.defn";
import { modelConnectionTable } from "@/server/database/models.schema";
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

  it("sends no thinking field when thinking is off on a model that cannot turn it off", async () => {
    const models = await service().models();
    const sonnet = models.getModel(WORK, "claude-sonnet-5-5");
    if (sonnet === undefined) throw new Error("no Sonnet");

    await ask(models, sonnet, "Hi");

    expect(claude.calls().at(-1)?.extraBody).not.toHaveProperty("thinking");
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
          status: "credentialUnreadable",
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
