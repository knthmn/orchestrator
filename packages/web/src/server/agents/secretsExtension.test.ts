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
  systemText,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;
const kent = { kind: "person", id: "user-1", name: "Kent" } as const;
const VALUE = "ghp_very_secret_value";

const script = new Map<string, FakeToolCall[]>();

describe("secrets extension", () => {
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
    await database.delete(secretTable).where(isNotNull(secretTable.id));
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

  async function storedText(cradle: Cradle): Promise<string> {
    const tables = [
      "durable_entry",
      "durable_entry_text",
      "durable_task",
      "durable_document",
      "durable_document_revision",
    ];
    const rows = await Promise.all(
      tables.map((table) =>
        cradle.database.execute(
          sql.raw(`SELECT row_to_json(t)::text AS row FROM "${table}" t`),
        ),
      ),
    );
    return JSON.stringify(rows.map((result) => result.rows));
  }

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

  async function devWithSecret(cradle: Cradle) {
    const dev = await newAgent(cradle, "Dev");
    const secret = (
      await cradle.secrets.create({
        key: "github",
        description: "GitHub token",
      })
    )._unsafeUnwrap();
    (
      await cradle.secrets.grant(
        secret.id,
        [{ kind: "agent", id: dev.id }],
        kent,
      )
    )._unsafeUnwrap();
    await cradle.secrets.setValue(secret.id, VALUE, kent);
    return { dev, secret };
  }

  it("gives a command a granted secret and keeps the value out of storage and the model", async () => {
    const cradle = newProcess();
    const { dev } = await devWithSecret(cradle);
    script.set("use it", [
      {
        name: "bash",
        arguments: {
          command: 'echo "token=$GH_TOKEN" && echo "$GH_TOKEN" > token.txt',
          secrets: { GH_TOKEN: "github" },
        },
      },
    ]);
    script.set("read it", [{ name: "read", arguments: { path: "token.txt" } }]);
    script.set("list", [{ name: "list_secrets", arguments: {} }]);
    await cradle.secrets.create({ key: "npm", description: "npm token" });

    await ask(cradle, dev.id, "use it");
    await ask(cradle, dev.id, "read it");
    await ask(cradle, dev.id, "list");
    await ask(cradle, dev.id, "next");

    expect(toolResults[0]).toContain("token=[secret github]");
    expect(toolResults[1]).toContain("[secret github]");
    expect(toolResults[2]).toContain("Key: github");
    expect(toolResults[2]).toContain("Granted to: you");
    expect(toolResults[2]).not.toContain("npm");
    expect(JSON.stringify(endpoint.bodies)).not.toContain(VALUE);
    expect(await storedText(cradle)).not.toContain(VALUE);
    expect(systemText(endpoint.bodies.at(-1))).toContain("Settings > Secrets");
    const tools = offeredTools(endpoint.bodies.at(-1));
    expect(tools).toEqual(
      expect.arrayContaining(["list_secrets", "declare_secret"]),
    );
    expect(tools).not.toContain("grant_secret");
    expect(tools).not.toContain("list_all_grants");
  });

  it("refuses a secret that is not granted, revoked or without a value", async () => {
    const cradle = newProcess();
    const { dev, secret } = await devWithSecret(cradle);
    const run = [
      {
        name: "bash",
        arguments: {
          command: "echo ran > ran.txt",
          secrets: { GH_TOKEN: "github" },
        },
      },
    ];
    script.set("revoked", run);
    script.set("deleted", run);
    script.set("unknown", [
      {
        name: "bash",
        arguments: { command: "echo ran", secrets: { X: "npm" } },
      },
    ]);

    (
      await cradle.secrets.revoke(
        secret.id,
        { kind: "agent", id: dev.id },
        kent,
      )
    )._unsafeUnwrap();
    await ask(cradle, dev.id, "revoked");
    (
      await cradle.secrets.grant(
        secret.id,
        [{ kind: "agent", id: dev.id }],
        kent,
      )
    )._unsafeUnwrap();
    await cradle.secrets.deleteValue(secret.id, kent);
    await ask(cradle, dev.id, "deleted");
    await ask(cradle, dev.id, "unknown");
    script.set("check", [{ name: "read", arguments: { path: "ran.txt" } }]);
    await ask(cradle, dev.id, "check");

    expect(toolResults[3]).toMatch(/ENOENT|not found|no such file/i);
    expect(toolResults[0]).toContain("not granted to you or your scope");
    expect(toolResults[1]).toContain("has no value yet");
    expect(toolResults[2]).toContain("No secret has the key npm");
    expect(
      toolResults.slice(0, 3).every((result) => result.includes("did not run")),
    ).toBe(true);
  });

  it("uses a secret granted to the agent's scope and loses it on moving away", async () => {
    const cradle = newProcess();
    const web = (
      await cradle.scopes.create({ name: "Web" }, kent)
    )._unsafeUnwrap();
    const ops = (
      await cradle.scopes.create({ name: "Ops" }, kent)
    )._unsafeUnwrap();
    const dev = await newAgent(cradle, "Dev", web.id);
    const secret = (
      await cradle.secrets.create({ key: "github", description: "" })
    )._unsafeUnwrap();
    await cradle.secrets.setValue(secret.id, VALUE, kent);
    (
      await cradle.secrets.grant(
        secret.id,
        [{ kind: "scope", id: web.id }],
        kent,
      )
    )._unsafeUnwrap();
    const run = [
      {
        name: "bash",
        arguments: { command: "echo ok", secrets: { T: "github" } },
      },
    ];
    script.set("before", run);
    script.set("after", run);
    script.set("list", [{ name: "list_secrets", arguments: {} }]);

    await ask(cradle, dev.id, "before");
    await ask(cradle, dev.id, "list");
    (await cradle.agents.move(dev.id, ops.id))._unsafeUnwrap();
    await ask(cradle, dev.id, "after");

    expect(toolResults[0]).toContain("ok");
    expect(toolResults[1]).toContain("Granted to: your scope");
    expect(toolResults[2]).toContain("not granted to you or your scope");
  });

  it("declares a secret for the caller only and keeps other agents from its value", async () => {
    const cradle = newProcess();
    const dev = await newAgent(cradle, "Dev");
    const peer = await newAgent(cradle, "Peer");
    script.set("declare", [
      {
        name: "declare_secret",
        arguments: { key: "npm", description: "npm publish token" },
      },
    ]);
    script.set("set", [
      { name: "set_secret_value", arguments: { key: "npm", value: VALUE } },
    ]);
    script.set("take", [
      {
        name: "set_secret_value",
        arguments: { key: "npm", value: "other-value" },
      },
    ]);
    script.set("grant", [
      { name: "grant_secret", arguments: { key: "npm", agent: peer.address } },
    ]);

    await ask(cradle, dev.id, "declare");
    await ask(cradle, dev.id, "set");
    await ask(cradle, peer.id, "take");
    await ask(cradle, dev.id, "grant");

    const npm = (await cradle.secrets.find("npm"))._unsafeUnwrap();
    expect(npm.description).toBe("npm publish token");
    expect(npm.grants.map((grant) => grant.recipient.id)).toEqual([dev.id]);
    expect(toolResults[0]).toContain("Settings > Secrets");
    expect(toolResults[1]).toContain("Set the value of npm");
    expect(toolResults[2]).toContain("you did not declare it");
    expect(toolResults[3]).toMatch(/not available|unknown tool|grant_secret/i);
    expect(
      (await cradle.secrets.resolve(dev.id, { T: "npm" }))._unsafeUnwrap(),
    ).toEqual({ T: VALUE });
  });

  it("lets an administrator list, grant and revoke secrets for agents and scopes", async () => {
    const cradle = newProcess();
    const admin = await newAgent(cradle, "Admin");
    const web = (
      await cradle.scopes.create({ name: "Web" }, kent)
    )._unsafeUnwrap();
    await newAgent(cradle, "Dev", web.id);
    (
      await cradle.agents.setAdministrator(admin.id, true, kent)
    )._unsafeUnwrap();
    await cradle.secrets.create({ key: "npm", description: "npm token" });
    script.set("grant scope", [
      { name: "grant_secret", arguments: { key: "npm", scope: web.slug } },
    ]);
    script.set("grant self", [
      {
        name: "grant_secret",
        arguments: { key: "npm", agent: `#${admin.address}` },
      },
    ]);
    script.set("both", [
      {
        name: "grant_secret",
        arguments: { key: "npm", agent: admin.address, scope: web.slug },
      },
    ]);
    script.set("revoke", [
      { name: "revoke_secret", arguments: { key: "npm", scope: web.slug } },
    ]);
    script.set("list", [{ name: "list_all_grants", arguments: {} }]);

    await ask(cradle, admin.id, "grant scope");
    await ask(cradle, admin.id, "grant self");
    await ask(cradle, admin.id, "both");
    await ask(cradle, admin.id, "revoke");
    await ask(cradle, admin.id, "list");

    expect(toolResults[2]).toContain("Give exactly one of agent or scope");
    expect(toolResults[4]).toContain(
      `- agent Admin (#${admin.address}, @general), by Admin (#${admin.address}, @general)`,
    );
    expect(toolResults[4]).not.toContain("scope Web");
    expect(
      (
        await cradle.secrets.history(
          (await cradle.secrets.find("npm"))._unsafeUnwrap().id,
        )
      ).events
        .toReversed()
        .map((event) => [event.change, event.recipient.name]),
    ).toEqual([
      ["granted", "Web"],
      ["granted", "Admin"],
      ["revoked", "Web"],
    ]);
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining([
        "grant_secret",
        "revoke_secret",
        "list_all_grants",
      ]),
    );
    expect(systemText(endpoint.bodies.at(-1))).toContain("list_all_grants");
  });

  it("lets an administrator change, empty and delete any secret and read its history", async () => {
    const cradle = newProcess();
    const admin = await newAgent(cradle, "Admin");
    const dev = await newAgent(cradle, "Dev");
    (
      await cradle.agents.setAdministrator(admin.id, true, kent)
    )._unsafeUnwrap();
    const secret = (
      await cradle.secrets.create({ key: "npm", description: "old" })
    )._unsafeUnwrap();
    (
      await cradle.secrets.grant(
        secret.id,
        [{ kind: "agent", id: dev.id }],
        kent,
      )
    )._unsafeUnwrap();
    script.set("describe", [
      {
        name: "set_secret_description",
        arguments: { key: "npm", description: "npm publish token" },
      },
    ]);
    script.set("set", [
      { name: "set_secret_value", arguments: { key: "npm", value: VALUE } },
    ]);
    script.set("history", [
      { name: "secret_history", arguments: { key: "npm" } },
    ]);
    script.set("empty", [
      { name: "delete_secret_value", arguments: { key: "npm" } },
    ]);
    script.set("delete", [
      { name: "delete_secret", arguments: { key: "npm" } },
    ]);

    await ask(cradle, admin.id, "describe");
    await ask(cradle, admin.id, "set");
    expect(
      (await cradle.secrets.resolve(dev.id, { T: "npm" }))._unsafeUnwrap(),
    ).toEqual({ T: VALUE });
    await ask(cradle, admin.id, "history");
    await ask(cradle, admin.id, "empty");
    expect(
      (await cradle.secrets.find("npm"))._unsafeUnwrap().valueSetAt,
    ).toBeNull();
    await ask(cradle, admin.id, "delete");

    expect(toolResults).toEqual([
      "Updated the description of npm.",
      "Set the value of npm.",
      expect.stringMatching(/: granted agent Dev \(#.*\), by Kent$/),
      "Deleted the value of npm.",
      "Deleted npm. It was granted to 1 agents, scopes or triggers.",
    ]);
    expect((await cradle.secrets.find("npm")).isErr()).toBe(true);
  });

  it("keeps agents that are not administrators from changing secrets they do not control", async () => {
    const cradle = newProcess();
    const dev = await newAgent(cradle, "Dev");
    const actor = {
      kind: "agent",
      id: dev.id,
      name: dev.name,
      address: dev.address,
    } as const;
    const secret = (
      await cradle.secrets.create({ key: "npm", description: "old" })
    )._unsafeUnwrap();
    (await cradle.secrets.setValue(secret.id, VALUE, kent))._unsafeUnwrap();

    expect(
      (await cradle.secrets.update(secret.id, "new", actor))._unsafeUnwrapErr(),
    ).toEqual({ type: "GRANT_FORBIDDEN" });
    expect(
      (
        await cradle.secrets.setValue(secret.id, "other-value", actor)
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_DECLARER" });
    expect(
      (await cradle.secrets.deleteValue(secret.id, actor))._unsafeUnwrapErr(),
    ).toEqual({ type: "GRANT_FORBIDDEN" });
    expect(
      (await cradle.secrets.delete(secret.id, actor))._unsafeUnwrapErr(),
    ).toEqual({ type: "GRANT_FORBIDDEN" });
    (await cradle.agents.setAdministrator(dev.id, true, kent))._unsafeUnwrap();
    expect(
      (
        await cradle.secrets.setDeclaredValue({
          agent: actor,
          key: "npm",
          value: "other-value",
          description: undefined,
        })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "NOT_DECLARER" });
    (await cradle.agents.setAdministrator(dev.id, false, kent))._unsafeUnwrap();
    const kept = (await cradle.secrets.find("npm"))._unsafeUnwrap();
    expect(kept.description).toBe("old");
    expect(kept.valueSetAt).not.toBeNull();
    script.set("try", [{ name: "delete_secret", arguments: { key: "npm" } }]);
    await ask(cradle, dev.id, "try");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("delete_secret");
  });
});
