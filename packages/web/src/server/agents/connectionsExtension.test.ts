import { isNotNull, sql } from "drizzle-orm";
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
  integrationObjectTable,
  integrationTable,
} from "@/server/database/integration.schema";
import { scopeTable } from "@/server/database/scope.schema";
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

const script = new Map<string, FakeToolCall[]>();

describe("connections extension", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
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
    await useEndpointAsPool(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    script.clear();
    toolResults.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    const { database } = getContainer().cradle;
    await database
      .delete(integrationTable)
      .where(isNotNull(integrationTable.id));
    await database.delete(grantEventTable).where(isNotNull(grantEventTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    await database
      .delete(scopeTable)
      .where(sql`${scopeTable.slug} <> 'general'`);
  });

  afterAll(async () => {
    await endpoint.close();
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

  const offeredTools = (body: unknown) =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  async function newAgent(cradle: Cradle, name: string, scopeId?: string) {
    return (
      await cradle.agents.create({
        name,
        role: "",
        instructions: "",
        ...(scopeId === undefined ? {} : { scopeId }),
      })
    )._unsafeUnwrap();
  }

  it("lists the connections granted to the agent or its scope", async () => {
    const cradle = newProcess();
    const web = (
      await cradle.scopes.create({ name: "Web" }, kent)
    )._unsafeUnwrap();
    const dev = await newAgent(cradle, "Dev", web.id);
    const github = (
      await cradle.integrations.create({ kind: "github", name: "Team GitHub" })
    )._unsafeUnwrap();
    await cradle.integrations.create({ kind: "notion", name: "Hidden" });
    script.set("list", [{ name: "list_connections", arguments: {} }]);

    await ask(cradle, dev.id, "list");
    (
      await cradle.integrations.grant(
        github.id,
        [{ kind: "scope", id: web.id }],
        "command",
        kent,
      )
    )._unsafeUnwrap();
    (
      await cradle.integrations.grant(
        github.id,
        [{ kind: "agent", id: dev.id }],
        "native",
        kent,
      )
    )._unsafeUnwrap();
    script.set("list again", [{ name: "list_connections", arguments: {} }]);
    await ask(cradle, dev.id, "list again");

    expect(toolResults[0]).toContain("No connections are granted");
    expect(toolResults[1]).toContain(`Connection: Team GitHub (${github.id})`);
    expect(toolResults[1]).toContain("Commands: allowed");
    expect(toolResults[1]).toMatch(
      /Granted to: (you and your scope|your scope and you)/,
    );
    expect(toolResults[1]).not.toContain("Hidden");
    const tools = offeredTools(endpoint.bodies.at(-1));
    expect(tools).toContain("list_connections");
    expect(tools).not.toContain("grant_connection");
  });

  it("lets an administrator set the event agent and remove object owners", async () => {
    const cradle = newProcess();
    const admin = await newAgent(cradle, "Admin");
    const lead = await newAgent(cradle, "Routing lead");
    const dev = await newAgent(cradle, "Routing dev");
    (
      await cradle.agents.setAdministrator(admin.id, true, kent)
    )._unsafeUnwrap();
    const github = (
      await cradle.integrations.create({
        kind: "github",
        name: "Owners GitHub",
      })
    )._unsafeUnwrap();
    await cradle.database.insert(integrationObjectTable).values({
      integrationId: github.id,
      objectRef: "acme/web#7",
      agentId: dev.id,
    });
    expect(
      (
        await cradle.integrations.setEventAgent(github.id, lead.id, {
          kind: "agent",
          id: dev.id,
          name: dev.name,
          address: dev.address,
        })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_ADMINISTRATOR" });
    script.set("event", [
      {
        name: "set_event_agent",
        arguments: { connection: "owners github", agent: `#${lead.address}` },
      },
    ]);
    script.set("owners", [
      {
        name: "list_object_owners",
        arguments: { connection: "owners github" },
      },
    ]);
    script.set("remove", [
      {
        name: "remove_object_owner",
        arguments: { connection: "owners github", object: "acme/web#7" },
      },
    ]);
    script.set("clear", [
      { name: "set_event_agent", arguments: { connection: "owners github" } },
    ]);

    for (const step of ["event", "owners", "remove", "clear"])
      await ask(cradle, admin.id, step);

    expect(toolResults[0]).toContain(
      "is now the event agent of Owners GitHub.",
    );
    expect(JSON.parse(toolResults[1] ?? "")).toMatchObject({
      total: 1,
      objects: [{ object: "acme/web#7" }],
    });
    expect(toolResults[2]).toBe("Removed the owner of acme/web#7.");
    expect(toolResults[3]).toBe("Owners GitHub has no event agent now.");
    expect(
      await cradle.integrations.owner(github.id, "acme/web#7"),
    ).toBeUndefined();
    expect(
      (await cradle.integrations.get(github.id))._unsafeUnwrap().eventAgentId,
    ).toBeNull();
  });

  it("shows the host of each GitLab connection", async () => {
    const cradle = newProcess();
    cradle.integrations.fetch = () =>
      Promise.resolve(Response.json({ id: 1, username: "bot" }));
    const dev = await newAgent(cradle, "Dev");
    const connections = [
      { name: "Hosted" },
      {
        name: "Own",
        credentialValue: "glpat-own",
        config: { instance: [{ url: "https://gitlab.example.com" }] },
      },
    ];
    for (const connection of connections) {
      const { id } = (
        await cradle.integrations.create({ kind: "gitlab", ...connection })
      )._unsafeUnwrap();
      (
        await cradle.integrations.grant(
          id,
          [{ kind: "agent", id: dev.id }],
          "native",
          kent,
        )
      )._unsafeUnwrap();
    }
    script.set("list", [{ name: "list_connections", arguments: {} }]);

    await ask(cradle, dev.id, "list");

    expect(toolResults[0]).toMatch(
      /Connection: Hosted .*\nService: GitLab\nHost: gitlab\.com\n/,
    );
    expect(toolResults[0]).toMatch(
      /Connection: Own .*\nService: GitLab\nHost: gitlab\.example\.com\n/,
    );
  });

  it("lets an administrator grant and revoke connections and records the history", async () => {
    const cradle = newProcess();
    const admin = await newAgent(cradle, "Admin");
    const web = (
      await cradle.scopes.create({ name: "Web" }, kent)
    )._unsafeUnwrap();
    (
      await cradle.agents.setAdministrator(admin.id, true, kent)
    )._unsafeUnwrap();
    const github = (
      await cradle.integrations.create({ kind: "github", name: "Org GitHub" })
    )._unsafeUnwrap();
    script.set("grant scope", [
      {
        name: "grant_connection",
        arguments: {
          connection: "org github",
          scope: web.slug,
          level: "native",
        },
      },
    ]);
    script.set("grant command", [
      {
        name: "grant_connection",
        arguments: {
          connection: github.id,
          scope: web.slug,
          level: "command",
        },
      },
    ]);
    script.set("both", [
      {
        name: "grant_connection",
        arguments: {
          connection: github.id,
          agent: admin.address,
          scope: web.slug,
          level: "native",
        },
      },
    ]);
    script.set("unknown", [
      {
        name: "grant_connection",
        arguments: { connection: "Missing", scope: web.slug, level: "native" },
      },
    ]);
    script.set("revoke", [
      {
        name: "revoke_connection",
        arguments: { connection: github.id, scope: web.slug },
      },
    ]);
    script.set("revoke again", [
      {
        name: "revoke_connection",
        arguments: { connection: github.id, scope: web.slug },
      },
    ]);

    for (const step of [
      "grant scope",
      "grant command",
      "both",
      "unknown",
      "revoke",
      "revoke again",
    ])
      await ask(cradle, admin.id, step);

    expect(toolResults[0]).toContain(
      `- scope Web, native, by Admin (#${admin.address}, @general) on`,
    );
    expect(toolResults[1]).toContain(
      `- scope Web, command, by Admin (#${admin.address}, @general) on`,
    );
    expect(toolResults[2]).toContain("Give exactly one of agent or scope");
    expect(toolResults[3]).toContain("No connection has that name or ID");
    expect(toolResults[4]).toContain("Granted to: nobody");
    expect(toolResults[5]).toContain("not granted to that agent or scope");
    expect(
      (await cradle.integrations.history(github.id)).events
        .toReversed()
        .map((event) => [
          event.change,
          event.level,
          event.recipient.name,
          event.actor?.name,
        ]),
    ).toEqual([
      ["granted", "native", "Web", "Admin"],
      ["level_changed", "command", "Web", "Admin"],
      ["revoked", "command", "Web", "Admin"],
    ]);
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining(["grant_connection", "revoke_connection"]),
    );
  });
});
