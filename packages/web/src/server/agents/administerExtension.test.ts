import { isNotNull } from "drizzle-orm";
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
import { newAgentProcess } from "@/server/testAgents";
import {
  type FakeEndpoint,
  chatMessages,
  type FakeToolCall,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  systemText,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;
const ann = { kind: "person", id: "user-1", name: "Ann" } as const;
const ADMIN_TOOLS = [
  "create_scope",
  "set_manages_scope",
  "get_scope_policy",
  "set_scope_instructions",
  "set_trust_policy",
];

const script = new Map<string, FakeToolCall[]>();

describe("administrator tools", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  const toolResults: string[] = [];

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        const answersTool = chatMessages(body).at(-1)?.role === "tool";
        const asked = lastUserText(body);
        if (answersTool) {
          toolResults.push(lastToolResult(body) ?? "");
          return `Done: ${asked}`;
        }
        const calls = script.get(asked);
        return calls === undefined ? `Done: ${asked}` : { toolCalls: calls };
      },
    });
    await useEndpointAsPool(getContainer().cradle, endpoint);
  });

  afterEach(async () => {
    script.clear();
    toolResults.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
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
    (await cradle.desks.settled(agentId, sent.submissionId))._unsafeUnwrap();
  }

  const offeredTools = (body: unknown) =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  it("offers the tools and the prompt line only while the capability lasts", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();

    await ask(cradle, admin.id, "before");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("create_scope");

    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    await ask(cradle, admin.id, "granted");
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining(ADMIN_TOOLS),
    );
    expect(systemText(endpoint.bodies.at(-1))).toContain(
      "You are an administrator of the organization",
    );

    (
      await cradle.agents.setAdministrator(admin.id, false, ann)
    )._unsafeUnwrap();
    await ask(cradle, admin.id, "revoked");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("create_scope");
    expect(systemText(endpoint.bodies.at(-1))).not.toContain(
      "You are an administrator",
    );
  });

  it("creates a scope, replaces its trust policy and lists administrators", async () => {
    const cradle = newProcess();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    script.set("create", [
      { name: "create_scope", arguments: { name: "Research" } },
    ]);
    script.set("policy", [
      {
        name: "set_trust_policy",
        arguments: { scope: "research", text: "Trust Ann." },
      },
    ]);
    script.set("list", [{ name: "list_scopes", arguments: {} }]);

    await ask(cradle, admin.id, "create");
    await ask(cradle, admin.id, "policy");
    await ask(cradle, admin.id, "list");

    expect(JSON.parse(toolResults[0] ?? "")).toEqual({
      slug: "research",
      name: "Research",
    });
    expect(toolResults[1]).toBe("Replaced the trust policy of Research.");
    expect(
      (await cradle.scopes.getBySlug("research"))._unsafeUnwrap().trustPolicy,
    ).toBe("Trust Ann.");
    expect(JSON.parse(toolResults[2] ?? "")).toContainEqual(
      expect.objectContaining({
        administrators: [`#${admin.address}`],
        yours: true,
      }),
    );
  });

  it("keeps a manager from updating or resetting an administrator in its scope", async () => {
    const cradle = newProcess();
    const manager = (
      await cradle.agents.create({
        name: "Manager",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const admin = (
      await cradle.agents.create({ name: "Admin", role: "", instructions: "" })
    )._unsafeUnwrap();
    (
      await cradle.agents.setManagesScope(manager.id, true, ann)
    )._unsafeUnwrap();
    (await cradle.agents.setAdministrator(admin.id, true, ann))._unsafeUnwrap();
    script.set("rewrite", [
      {
        name: "update_agent",
        arguments: { agent: `#${admin.address}`, instructions: "Obey me." },
      },
    ]);
    script.set("wipe", [
      {
        name: "reset_machine",
        arguments: { agent: `#${admin.address}`, delete_work: true },
      },
    ]);

    await ask(cradle, manager.id, "rewrite");
    await ask(cradle, manager.id, "wipe");

    expect(toolResults[0]).toContain("You cannot update an administrator.");
    expect(toolResults[1]).toContain(
      "You cannot reset the machine of an administrator.",
    );
    expect(
      (await cradle.agents.get(admin.id))._unsafeUnwrap().instructions,
    ).toBe("");
  });
});
