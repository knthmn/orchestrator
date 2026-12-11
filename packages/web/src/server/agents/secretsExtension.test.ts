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
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { rootDefaultAgent, useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;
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
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    script.clear();
    toolResults.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    const { database } = getContainer().cradle;
    await database.delete(secretTable).where(isNotNull(secretTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
    await database.delete(scopeTable).where(isNotNull(scopeTable.parentId));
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

  async function devWithSecret(cradle: Cradle) {
    const dev = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    const secret = (
      await cradle.secrets.create({
        key: "github",
        description: "GitHub token",
        agentIds: [dev.id],
      })
    )._unsafeUnwrap();
    await cradle.secrets.setValue(secret.id, VALUE);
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
    await cradle.secrets.create({
      key: "npm",
      description: "npm token",
      agentIds: [],
    });

    await ask(cradle, dev.id, "use it");
    await ask(cradle, dev.id, "read it");
    await ask(cradle, dev.id, "list");
    await ask(cradle, dev.id, "next");

    expect(toolResults[0]).toContain("token=[secret github]");
    expect(toolResults[1]).toContain("[secret github]");
    expect(toolResults[2]).toContain("Key: github");
    expect(toolResults[2]).not.toContain("npm");
    expect(JSON.stringify(endpoint.bodies)).not.toContain(VALUE);
    expect(await storedText(cradle)).not.toContain(VALUE);
    expect(systemText(endpoint.bodies.at(-1))).toContain("Settings > Secrets");
    expect(offeredTools(endpoint.bodies.at(-1))).toContain("list_secrets");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain(
      "declare_secret",
    );
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain(
      "list_all_secrets",
    );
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

    await cradle.secrets.revoke(secret.id, dev.id);
    await ask(cradle, dev.id, "revoked");
    await cradle.secrets.grant(secret.id, dev.id);
    await cradle.secrets.deleteValue(secret.id);
    await ask(cradle, dev.id, "deleted");
    await ask(cradle, dev.id, "unknown");
    script.set("check", [{ name: "read", arguments: { path: "ran.txt" } }]);
    await ask(cradle, dev.id, "check");

    expect(toolResults[3]).toMatch(/ENOENT|not found|no such file/i);
    expect(toolResults[0]).toContain("not granted to you");
    expect(toolResults[1]).toContain("has no value yet");
    expect(toolResults[2]).toContain(
      "No secret with the key npm belongs to your scope",
    );
    expect(
      toolResults.slice(0, 3).every((result) => result.includes("did not run")),
    ).toBe(true);
  });

  it("lets an agent that manages its scope declare, grant and revoke secrets", async () => {
    const cradle = newProcess();
    const lead = await rootDefaultAgent(cradle);
    const dev = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
    script.set("declare", [
      {
        name: "declare_secret",
        arguments: { key: "npm", description: "npm publish token" },
      },
    ]);
    script.set("grant", [
      { name: "grant_secret", arguments: { key: "npm", agent: dev.address } },
    ]);
    script.set("declare duplicate", [
      {
        name: "declare_secret",
        arguments: { key: "npm", agents: [dev.address, `#${dev.address}`] },
      },
    ]);
    script.set("revoke", [
      {
        name: "revoke_secret",
        arguments: { key: "npm", agent: `#${lead.address}` },
      },
    ]);
    script.set("list", [{ name: "list_all_secrets", arguments: {} }]);

    await ask(cradle, lead.id, "declare");
    await ask(cradle, lead.id, "grant");
    await ask(cradle, lead.id, "declare duplicate");
    await ask(cradle, lead.id, "revoke");
    await ask(cradle, lead.id, "list");

    const npm = (
      await cradle.secrets.find((await cradle.scopes.root()).id, "npm")
    )._unsafeUnwrap();
    expect(npm.description).toBe("npm publish token");
    expect(npm.agentIds).toEqual([dev.id]);
    expect(toolResults[0]).toContain("Settings > Secrets");
    expect(toolResults.at(-1)).toContain(`Granted to: #${dev.address}`);
    expect(
      cradle.agentExtensions.secretsManage.tools?.map((tool) => tool.name),
    ).not.toContain("list_secrets");
  });

  it("keeps secret tools inside the scope that owns the secret", async () => {
    const cradle = newProcess();
    const lead = await rootDefaultAgent(cradle);
    const root = await cradle.scopes.root();
    const web = (
      await cradle.scopes.create({ parentId: root.id, name: "Web" })
    )._unsafeUnwrap();
    const api = (
      await cradle.scopes.create({ parentId: root.id, name: "Api" })
    )._unsafeUnwrap();
    const webDev = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
        tier: "medium",
        scopeId: web.id,
      })
    )._unsafeUnwrap();
    const apiDev = (
      await cradle.agents.create({
        name: "Api Dev",
        role: "",
        instructions: "",
        tier: "medium",
        scopeId: api.id,
      })
    )._unsafeUnwrap();
    await cradle.secrets.create({
      key: "github",
      description: "",
      agentIds: [],
    });
    script.set("declare", [
      {
        name: "declare_secret",
        arguments: { key: "github", scope: "web", agents: [webDev.address] },
      },
    ]);
    script.set("grant outside", [
      {
        name: "grant_secret",
        arguments: { key: "github", agent: `#${apiDev.address}`, scope: "web" },
      },
    ]);
    script.set("list", [{ name: "list_all_secrets", arguments: {} }]);
    script.set("store", [
      {
        name: "set_secret_value",
        arguments: { key: "npm", value: "npm-token-value" },
      },
    ]);
    script.set("mine", [{ name: "list_secrets", arguments: {} }]);

    await ask(cradle, lead.id, "declare");
    await ask(cradle, lead.id, "grant outside");
    await ask(cradle, lead.id, "list");
    await ask(cradle, webDev.id, "store");
    await ask(cradle, webDev.id, "mine");

    const github = (
      await cradle.secrets.find(web.id, "github")
    )._unsafeUnwrap();
    expect(github.agentIds).toEqual([webDev.id]);
    expect(toolResults[1]).toContain("only to agents in its scope");
    expect(toolResults[2]).toContain("Scope: web");
    expect(toolResults[2]).toContain("Shadows a secret");
    expect((await cradle.secrets.find(web.id, "npm")).isOk()).toBe(true);
    expect((await cradle.secrets.find(root.id, "npm")).isErr()).toBe(true);
    expect(toolResults[4]).toContain("Scope: web");
    expect(toolResults[0]).toContain(
      "It shadows the secret github of the scope @organization",
    );

    script.set("shadow", [
      {
        name: "set_secret_value",
        arguments: { key: "github", value: "other-token-value" },
      },
    ]);
    script.set("grant nearest", [
      {
        name: "grant_secret",
        arguments: { key: "github", agent: webDev.address },
      },
    ]);
    await cradle.secrets.delete(github.id);
    await ask(cradle, webDev.id, "shadow");
    expect(toolResults[5]).toContain(
      "The key github belongs to the secret of the scope @organization",
    );
    expect((await cradle.secrets.find(web.id, "github")).isErr()).toBe(true);

    await cradle.secrets.create({
      scopeId: web.id,
      key: "github",
      description: "",
      agentIds: [],
    });
    await ask(cradle, lead.id, "grant nearest");
    expect(toolResults[6]).toContain(
      "belong to more than one scope the agent can see: @web, @organization",
    );

    await cradle.secrets.create({
      key: "deploy",
      description: "",
      agentIds: [],
    });
    (await cradle.agents.setManagesScope(webDev.id, true))._unsafeUnwrap();
    script.set("shadow deploy", [
      {
        name: "set_secret_value",
        arguments: { key: "deploy", value: "web-deploy-value" },
      },
    ]);
    await ask(cradle, webDev.id, "shadow deploy");
    expect(toolResults[7]).toContain(
      "It shadows the secret deploy of the scope @organization",
    );
    expect((await cradle.secrets.find(web.id, "deploy")).isOk()).toBe(true);
  });

  it("lets a project manager pass on a root secret and reports recursive revocation", async () => {
    const cradle = newProcess();
    const lead = await rootDefaultAgent(cradle);
    const team = (
      await cradle.scopes.create({
        parentId: lead.scopeId,
        name: "Delegation Team",
      })
    )._unsafeUnwrap();
    const createAgent = async (name: string) =>
      (
        await cradle.agents.create({
          name,
          role: "",
          instructions: "",
          tier: "medium",
          scopeId: team.id,
        })
      )._unsafeUnwrap();
    const manager = await createAgent("Project Manager");
    const worker = await createAgent("Project Worker");
    await cradle.agents.setManagesScope(manager.id, true);
    const secret = (
      await cradle.secrets.create({
        key: "shared",
        description: "Shared root token",
        agentIds: [manager.id],
      })
    )._unsafeUnwrap();
    script.set("pass on", [
      {
        name: "grant_secret",
        arguments: {
          key: "shared",
          agent: worker.address,
          scope: "organization",
        },
      },
    ]);
    script.set("my grants", [{ name: "list_secrets", arguments: {} }]);
    script.set("remove manager grant", [
      {
        name: "revoke_secret",
        arguments: {
          key: "shared",
          agent: manager.address,
          scope: "organization",
        },
      },
    ]);
    await ask(cradle, manager.id, "pass on");
    expect(
      (await cradle.secrets.get(secret.id))._unsafeUnwrap().agentIds,
    ).toContain(worker.id);
    await ask(cradle, manager.id, "my grants");
    expect(toolResults.at(-1)).toContain("You can pass this secret on");
    expect(toolResults.at(-1)).toContain("Project Manager (agent)");
    await ask(cradle, lead.id, "remove manager grant");
    expect(toolResults.at(-1)).toContain("Removed 2 grants");
    expect(
      (await cradle.secrets.get(secret.id))._unsafeUnwrap().agentIds,
    ).toEqual([]);
  });

  it("grants secrets only to agents in the scopes the caller manages", async () => {
    const cradle = newProcess();
    await rootDefaultAgent(cradle);
    const root = await cradle.scopes.root();
    const team = (
      await cradle.scopes.create({ parentId: root.id, name: "Secret Team" })
    )._unsafeUnwrap();
    const newAgent = async (name: string, scopeId: string) =>
      (
        await cradle.agents.create({
          name,
          role: "",
          instructions: "",
          tier: "medium",
          scopeId,
        })
      )._unsafeUnwrap();
    const manager = await newAgent("Team Lead", team.id);
    const teamDev = await newAgent("Team Dev", team.id);
    const outsider = await newAgent("Outsider", root.id);
    (await cradle.agents.setManagesScope(manager.id, true))._unsafeUnwrap();
    script.set("declare", [
      { name: "declare_secret", arguments: { key: "gh" } },
    ]);
    script.set("grant dev", [
      {
        name: "grant_secret",
        arguments: { key: "gh", agent: teamDev.address },
      },
    ]);
    script.set("grant outsider", [
      {
        name: "grant_secret",
        arguments: {
          key: "gh",
          agent: `#${outsider.address}`,
          scope: "secret-team",
        },
      },
    ]);

    await ask(cradle, manager.id, "declare");
    await ask(cradle, manager.id, "grant dev");
    await ask(cradle, manager.id, "grant outsider");

    const gh = (await cradle.secrets.find(team.id, "gh"))._unsafeUnwrap();
    expect(gh.agentAddresses.toSorted()).toEqual(
      [teamDev.address, manager.address].toSorted(),
    );
    expect(toolResults.at(-1)).toBe(
      `The agent #${outsider.address} is outside the scopes you manage. Use list_scopes to see them.`,
    );
  });
});
