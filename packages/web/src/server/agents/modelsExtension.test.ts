import { isNotNull, like, sql } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
} from "vite-plus/test";

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { grantEventTable } from "@/server/database/grant.schema";
import {
  modelConnectionTable,
  modelPoolTable,
} from "@/server/database/models.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { secretTable } from "@/server/database/secret.schema";
import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeEndpoint,
  type FakeToolCall,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;
const kent = { kind: "person", id: "user-1", name: "Kent" } as const;
const KEY = "sk-admin-models-test-key";

const script = new Map<string, FakeToolCall[]>();

describe("models administer extension", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  let target: FakeEndpoint;
  const toolResults: string[] = [];

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        const answersTool = chatMessages(body).at(-1)?.role === "tool";
        const result = answersTool ? lastToolResult(body) : undefined;
        const asked = lastUserText(body);
        const calls = script.get(asked);
        if (calls !== undefined && result === undefined) {
          return { toolCalls: calls };
        }
        if (result !== undefined) toolResults.push(result);
        return `Done: ${asked}`;
      },
    });
    target = await startFakeEndpoint({ answer: () => "pong" });
    await useEndpointAsPool(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    script.clear();
    toolResults.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    const { database } = getContainer().cradle;
    await database
      .delete(modelPoolTable)
      .where(like(modelPoolTable.name, "Admin %"));
    await database
      .delete(modelConnectionTable)
      .where(like(modelConnectionTable.name, "Admin %"));
    await database.delete(secretTable).where(isNotNull(secretTable.id));
    await database.delete(grantEventTable).where(isNotNull(grantEventTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    await database
      .delete(scopeTable)
      .where(sql`${scopeTable.slug} <> 'general'`);
  });

  afterAll(async () => {
    await endpoint.close();
    await target.close();
  });

  function newProcess(): Cradle {
    const process = newAgentProcess(getContainer().cradle);
    processes.push(process);
    return process.cradle;
  }

  async function ask(cradle: Cradle, agentId: string, content: string) {
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from,
      })
    )._unsafeUnwrap();
    return (
      await cradle.desks.settled(agentId, sent.submissionId)
    )._unsafeUnwrap();
  }

  const offeredTools = (body: unknown): string[] =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  async function newAgent(cradle: Cradle, name: string) {
    return (
      await cradle.agents.create({ name, role: "", instructions: "" })
    )._unsafeUnwrap();
  }

  it("lets an administrator manage model connections and pools without seeing keys", async () => {
    const cradle = newProcess();
    const admin = await newAgent(cradle, "Models admin");
    (
      await cradle.agents.setAdministrator(admin.id, true, kent)
    )._unsafeUnwrap();
    const secret = (
      await cradle.secrets.create({
        key: "admin-model-key",
        description: "Endpoint key",
      })
    )._unsafeUnwrap();
    (
      await cradle.secrets.grant(
        secret.id,
        [{ kind: "agent", id: admin.id }],
        kent,
      )
    )._unsafeUnwrap();
    await cradle.secrets.setValue(secret.id, KEY, kent);
    const steps: [string, FakeToolCall][] = [
      [
        "add",
        {
          name: "save_endpoint_connection",
          arguments: {
            name: "Admin local",
            base_url: target.baseUrl,
            models: [{ id: "echo" }],
            key_secret: "admin-model-key",
          },
        },
      ],
      ["list", { name: "list_model_connections", arguments: {} }],
      [
        "test",
        {
          name: "test_model_connection",
          arguments: { connection: "admin local" },
        },
      ],
      [
        "pool",
        {
          name: "save_model_pool",
          arguments: {
            name: "Admin pool",
            entries: [
              { connection: "Admin local", model: "echo", thinking: "off" },
            ],
          },
        },
      ],
      [
        "rename",
        {
          name: "rename_model_connection",
          arguments: { connection: "Admin local", name: "Admin renamed" },
        },
      ],
      ["pools", { name: "list_model_pools", arguments: {} }],
      [
        "remove pool",
        { name: "remove_model_pool", arguments: { pool: "admin pool" } },
      ],
      [
        "remove",
        {
          name: "remove_model_connection",
          arguments: { connection: "Admin renamed" },
        },
      ],
    ];
    for (const [step, call] of steps) script.set(step, [call]);

    for (const [step] of steps) await ask(cradle, admin.id, step);

    expect(toolResults[0]).toBe("Saved the model connection Admin local.");
    const listed = JSON.parse(toolResults[1] ?? "") as {
      connections: { name: string; status: string; base_url?: string }[];
    };
    expect(
      listed.connections.find((item) => item.name === "Admin local"),
    ).toMatchObject({ status: "keyStored", base_url: target.baseUrl });
    expect(JSON.parse(toolResults[2] ?? "")).toMatchObject({ ok: true });
    expect(
      target.requests.some(
        (request) => request.authorization === `Bearer ${KEY}`,
      ),
    ).toBe(true);
    expect(toolResults[3]).toBe("Created the model pool Admin pool.");
    expect(toolResults[4]).toBe("Renamed Admin local to Admin renamed.");
    const pools = JSON.parse(toolResults[5] ?? "") as {
      name: string;
      entries: { connection_name?: string }[];
    }[];
    expect(pools.find((pool) => pool.name === "Admin pool")).toMatchObject({
      entries: [{ connection_name: "Admin renamed" }],
    });
    expect(toolResults[6]).toBe("Removed the model pool Admin pool.");
    expect(toolResults[7]).toBe("Removed the model connection Admin renamed.");
    expect(toolResults.join("\n")).not.toContain(KEY);
    expect(JSON.stringify(endpoint.bodies)).not.toContain(KEY);
    expect(
      (await cradle.modelProviders.list()).connections.some((item) =>
        item.name.startsWith("Admin "),
      ),
    ).toBe(false);
  });

  it("refuses a secret that is not granted and hides a failed test's provider text", async () => {
    const cradle = newProcess();
    const admin = await newAgent(cradle, "Models checker");
    (
      await cradle.agents.setAdministrator(admin.id, true, kent)
    )._unsafeUnwrap();
    const secret = (
      await cradle.secrets.create({
        key: "admin-ungranted-key",
        description: "Not granted",
      })
    )._unsafeUnwrap();
    await cradle.secrets.setValue(secret.id, KEY, kent);
    const failing = await startFakeEndpoint({ echoAuthorization: true });
    try {
      script.set("ungranted", [
        {
          name: "save_endpoint_connection",
          arguments: {
            name: "Admin ungranted",
            base_url: target.baseUrl,
            models: [{ id: "echo" }],
            key_secret: "admin-ungranted-key",
          },
        },
      ]);
      script.set("add failing", [
        {
          name: "save_endpoint_connection",
          arguments: {
            name: "Admin failing",
            base_url: failing.baseUrl,
            models: [{ id: "echo" }],
          },
        },
      ]);
      script.set("test failing", [
        {
          name: "test_model_connection",
          arguments: { connection: "Admin failing" },
        },
      ]);

      for (const step of ["ungranted", "add failing", "test failing"])
        await ask(cradle, admin.id, step);

      expect(toolResults[0]).toContain("is not granted to you");
      expect(toolResults[1]).toBe("Saved the model connection Admin failing.");
      expect(JSON.parse(toolResults[2] ?? "")).toEqual({
        ok: false,
        model: "echo",
        reason: "failed",
      });
    } finally {
      await failing.close();
    }
  });

  it("refuses the tools and the service writes to non-administrators", async () => {
    const cradle = newProcess();
    const dev = await newAgent(cradle, "Models dev");
    const actor = {
      kind: "agent",
      id: dev.id,
      name: dev.name,
      address: dev.address,
    } as const;
    script.set("list", [{ name: "list_model_pools", arguments: {} }]);

    await ask(cradle, dev.id, "list");

    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain(
      "list_model_pools",
    );
    expect(
      (
        await cradle.modelPools.create(
          { name: "Admin refused", entries: [] },
          actor,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    expect(
      (
        await cradle.modelProviders.saveEndpoint(
          {
            name: "Admin refused",
            baseUrl: target.baseUrl,
            models: [
              {
                id: "echo",
                name: "Echo",
                contextWindow: 32_768,
                maxTokens: 1024,
                images: false,
                reasoning: false,
              },
            ],
          },
          actor,
        )
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    const defaultId = await cradle.modelPools.defaultPoolId();
    expect(
      (
        await cradle.modelPools.makeDefault(defaultId, actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
  });
});
