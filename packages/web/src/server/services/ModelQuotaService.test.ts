import type {
  Api,
  AssistantMessage,
  Model,
  Models,
} from "@earendil-works/pi-ai";
import { asValue } from "awilix";
import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import {
  modelConnectionTable,
  modelQuotaTable,
} from "@/server/database/models.schema";
import { ModelQuotaService } from "@/server/services/ModelQuotaService";
import { createFakeClaude } from "@/server/testFakeClaude";
import { useTestDependencies } from "@/server/testUtils";

const WORK: ModelConnectionId = "conn-work00000000";
const API: ModelConnectionId = "conn-api000000000";

const USAGE_NOW = Date.now();
const usageReset = (hours: number) =>
  new Date(USAGE_NOW + hours * 3_600_000).toISOString();

const USAGE = {
  five_hour: { utilization: 62, resets_at: usageReset(2) },
  seven_day: { utilization: 31, resets_at: usageReset(72) },
  seven_day_opus: { utilization: 12, resets_at: usageReset(72) },
};

describe("ModelQuotaService", () => {
  const { getContainer, nukeAppState } = useTestDependencies();
  const database = () => getContainer().resolve("database");
  const claude = createFakeClaude();
  const usage = vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify(USAGE), {
        headers: { "content-type": "application/json" },
      }),
    ),
  );

  beforeAll(() => {
    getContainer().register({ claudeCommand: asValue(claude.command) });
  });

  beforeEach(async () => {
    await nukeAppState();
    usage.mockClear();
    vi.stubGlobal("fetch", usage);
    await database()
      .insert(modelConnectionTable)
      .values([
        { id: WORK, kind: "anthropic", name: "Work" },
        { id: API, kind: "anthropic-api", name: "API" },
      ]);
    await getContainer()
      .resolve("modelCredentials")
      .put(database(), WORK, {
        type: "oauth",
        access: "sk-ant-oat01-work",
        refresh: "refresh",
        expires: Date.now() + 3_600_000,
      });
    await getContainer().resolve("modelProviders").reload();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const newService = () => new ModelQuotaService(getContainer().cradle);

  it("lists the windows of a Claude subscription and nothing for an API key", async () => {
    const { quotas } = await newService().list();

    expect(quotas.map((quota) => quota.connectionId)).toEqual([WORK]);
    expect(
      quotas[0]?.windows.map((window) => [window.id, window.used]),
    ).toEqual([
      ["5h", 0.62],
      ["7d", 0.31],
      ["7d:opus", 0.12],
    ]);
    const [request] = usage.mock.calls[0] as unknown as [string, RequestInit];
    expect(request).toBe("https://api.anthropic.com/api/oauth/usage");
  });

  it("pulls at most once every 3 minutes, also across a restart", async () => {
    const first = newService();
    await first.list();
    await first.list();
    await vi.waitFor(async () => {
      const rows = await database().select().from(modelQuotaTable);
      expect(rows[0]?.entry.lastFetchAt).toBeDefined();
    });

    const restarted = newService();
    const { quotas } = await restarted.list();

    expect(usage).toHaveBeenCalledOnce();
    expect(quotas[0]?.windows).toHaveLength(3);
  });

  it("removes the stored quota with its connection", async () => {
    await newService().list();
    await vi.waitFor(async () => {
      expect(await database().select().from(modelQuotaTable)).toHaveLength(1);
    });

    await database()
      .delete(modelConnectionTable)
      .where(eq(modelConnectionTable.id, WORK));

    expect(await database().select().from(modelQuotaTable)).toEqual([]);
  });

  it("updates the windows from an answer without a pull, for Claude Code only", async () => {
    const service = newService();
    const answer = (api: string) =>
      ({
        role: "assistant",
        content: [{ type: "text", text: "OK" }],
        api,
        provider: WORK,
        model: "claude-haiku-5-5",
        stopReason: "stop",
        timestamp: 0,
        diagnostics: [
          {
            type: "claude-code.quota-headers",
            timestamp: 0,
            details: {
              "anthropic-ratelimit-unified-5h-utilization": "0.42",
              "anthropic-ratelimit-unified-5h-reset": String(
                Math.floor(Date.now() / 1000) + 3600,
              ),
            },
          },
        ],
      }) as unknown as AssistantMessage;
    const base = await getContainer().resolve("modelProviders").models();
    const fake = Object.create(base) as Models;
    fake.completeSimple = (model: Model<Api>) =>
      Promise.resolve(answer(model.api));
    const models = service.wrap(fake);
    const claudeModel = models.getModels(WORK)[0];
    if (claudeModel === undefined) throw new Error("No Claude model");

    await models.completeSimple(claudeModel, { messages: [] });
    await models.completeSimple(
      { ...claudeModel, provider: API, api: "anthropic-messages" },
      { messages: [] },
    );

    await vi.waitFor(() => {
      expect(service.tracker.peek(WORK)?.windows[0]?.used).toBe(0.42);
    });
    expect(service.tracker.peek(API)).toBeUndefined();
    const { quotas } = await service.list();
    expect(quotas[0]?.windows.map((window) => window.used)).toEqual([0.42]);
    expect(usage).not.toHaveBeenCalled();
  });
});
