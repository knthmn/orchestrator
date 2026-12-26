import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

const script = new Map<string, FakeToolCall[]>();

describe("global skill tools", () => {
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
    await useEndpointAsPool(getContainer().cradle, endpoint);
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
      .where(isNotNull(scopeTable.id));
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

  it("lists and reads global skills, enables them for managers only, and offers the tools by role", async () => {
    const cradle = newProcess();
    const person = { kind: "person" as const, id: "user-1", name: "Ann" };
    const release = (
      await cradle.scopes.create({ name: "Release" }, person)
    )._unsafeUnwrap();
    const web = (
      await cradle.scopes.create({ name: "Web" }, person)
    )._unsafeUnwrap();
    const manager = await newAgent(cradle, "Manager", web.id);
    (
      await cradle.agents.setManagesScope(manager.id, true, person)
    )._unsafeUnwrap();
    const worker = await newAgent(cradle, "Worker", web.id);
    for (const [name, description] of [
      ["checklist", "Cut a release."],
      ["hidden", "Local only."],
    ] as const) {
      const dir = join(cradle.skills.scopeDir(release.id), name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "SKILL.md"),
        `---\nname: ${name}\ndescription: ${description}\n---\n`,
      );
      await cradle.skills.saveFromDisk(release.id, name, null);
    }
    const skill = (
      await cradle.skills.get({ scope: release.slug, name: "checklist" })
    )._unsafeUnwrap();
    await cradle.skills.publish(
      { scope: release.slug, name: "checklist" },
      { userId: "user-1" },
    );

    script.set("list", [{ name: "list_global_skills", arguments: {} }]);
    await ask(cradle, worker.id, "list");
    expect(offeredTools(endpoint.bodies.at(-1))).toContain(
      "list_global_skills",
    );
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("enable_skill");
    expect(toolResults.at(-1)).toContain(
      `- checklist (id ${skill.id}, scope ${release.slug}, not enabled for your scope): Cut a release.`,
    );
    expect(toolResults.at(-1)).not.toContain("hidden");

    script.set("read", [
      { name: "list_global_skills", arguments: { id: skill.id } },
    ]);
    await ask(cradle, worker.id, "read");
    expect(toolResults.at(-1)).toContain("name: checklist");

    script.set("enable", [
      { name: "enable_skill", arguments: { id: skill.id } },
    ]);
    await ask(cradle, manager.id, "enable");
    expect(offeredTools(endpoint.bodies.at(-1))).toContain("enable_skill");
    expect(toolResults.at(-1)).toContain("Enabled.");
    expect(
      (await cradle.skills.visibleFor(web.id)).map((visible) => visible.name),
    ).toEqual(["checklist"]);

    script.set("disable", [
      { name: "disable_skill", arguments: { id: skill.id } },
    ]);
    await ask(cradle, manager.id, "disable");
    expect(toolResults.at(-1)).toContain("Disabled.");
    expect(await cradle.skills.visibleFor(web.id)).toEqual([]);
  });
});
