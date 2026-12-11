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
import { userTable } from "@/server/database/auth.schema";
import { scopeTable } from "@/server/database/scope.schema";
import { skillTable } from "@/server/database/skill.schema";
import { newAgentProcess } from "@/server/testAgents";
import {
  type FakeEndpoint,
  chatMessages,
  type FakeToolCall,
  lastToolResult,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

const script = new Map<string, FakeToolCall[]>();

describe("move_skill", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  const toolResults: string[] = [];

  beforeAll(async () => {
    await getContainer().cradle.database.insert(userTable).values({
      id: "user-1",
      name: "Ann",
      email: "ann@example.com",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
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
    await getContainer()
      .cradle.database.delete(skillTable)
      .where(isNotNull(skillTable.id));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
    await getContainer()
      .cradle.database.delete(scopeTable)
      .where(isNotNull(scopeTable.parentId));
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
        tier: "medium",
        ...(scopeId === undefined ? {} : { scopeId }),
      })
    )._unsafeUnwrap();
  }

  it("moves within the manager tree, refuses collisions and outside scopes, and hides the tool from workers", async () => {
    const cradle = newProcess();
    const root = await cradle.scopes.root();
    const project = (
      await cradle.scopes.create({ name: "Project", parentId: root.id })
    )._unsafeUnwrap();
    const child = (
      await cradle.scopes.create({ name: "Child", parentId: project.id })
    )._unsafeUnwrap();
    const sibling = (
      await cradle.scopes.create({ name: "Sibling", parentId: root.id })
    )._unsafeUnwrap();
    const manager = await newAgent(cradle, "Manager", project.id);
    (await cradle.agents.setManagesScope(manager.id, true))._unsafeUnwrap();
    const worker = await newAgent(cradle, "Worker", child.id);
    (
      await cradle.skills.create(
        { scopeId: project.id, name: "deploy", description: "Deploy" },
        "user-1",
      )
    )._unsafeUnwrap();
    (
      await cradle.skills.create(
        { scopeId: child.id, name: "deploy", description: "Deploy" },
        "user-1",
      )
    )._unsafeUnwrap();
    script.set("collision", [
      {
        name: "move_skill",
        arguments: { name: "deploy", from: project.slug, to: child.slug },
      },
    ]);
    await ask(cradle, manager.id, "collision");
    expect(offeredTools(endpoint.bodies.at(-1))).toContain("move_skill");
    expect(toolResults.at(-1)).toContain("already has a skill");
    await cradle.skills.delete({ scope: child.slug, name: "deploy" });
    script.set("move", [
      {
        name: "move_skill",
        arguments: { name: "deploy", from: project.slug, to: child.slug },
      },
    ]);
    await ask(cradle, manager.id, "move");
    expect(
      (await cradle.skills.get({ scope: child.slug, name: "deploy" })).isOk(),
    ).toBe(true);
    expect(
      (
        await cradle.skills.get({ scope: project.slug, name: "deploy" })
      ).isErr(),
    ).toBe(true);
    for (const [label, fromScope, toScope] of [
      ["outside target", child.slug, sibling.slug],
      ["outside source", sibling.slug, child.slug],
      ["ancestor", child.slug, root.slug],
    ] as const) {
      script.set(label, [
        {
          name: "move_skill",
          arguments: { name: "deploy", from: fromScope, to: toScope },
        },
      ]);
      await ask(cradle, manager.id, label);
      expect(toolResults.at(-1)).toContain("only between scopes you manage");
    }
    await ask(cradle, worker.id, "hello");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("move_skill");
  });
});
