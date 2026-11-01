import type { SubmissionRecord } from "@earendil-works/pi-durable";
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
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

const script = new Map<string, FakeToolCall[]>();

describe("agent tools", () => {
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
    const controller = new AbortController();
    const stream = (
      await cradle.desks.events(agentId, controller.signal)
    )._unsafeUnwrap();
    const sent = (
      await cradle.desks.send(agentId, {
        content,
        requestId: `${agentId}-${content}`,
        from,
      })
    )._unsafeUnwrap();
    for await (const batch of stream) {
      const settled = batch.find(
        (event): event is { type: "submission"; record: SubmissionRecord } =>
          event.type === "submission" &&
          event.record.id === sent.submissionId &&
          (event.record.status === "done" ||
            event.record.status === "unanswered"),
      );
      if (settled !== undefined) {
        controller.abort();
        return settled.record;
      }
    }
    throw new Error("The event stream ended");
  }

  const offeredTools = (body: unknown) =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  it("tells an agent who it is and offers it no lead tools", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "Builds the web app",
        instructions: "Run the tests.",
        tier: "medium",
      })
    )._unsafeUnwrap();

    await ask(cradle, agent.id, "hello");

    const prompt = systemText(endpoint.bodies.at(-1));
    expect(prompt).toContain("You are Web Dev (@web-dev), Builds the web app.");
    expect(prompt).toContain("Run the tests.");
    expect(offeredTools(endpoint.bodies.at(-1))).not.toContain("create_agent");
  });

  it("refuses a blank name and a role of more than one line", async () => {
    const cradle = newProcess();
    const lead = await cradle.agents.lead();
    script.set("blank", [
      {
        name: "create_agent",
        arguments: { name: "   ", role: "", instructions: "", tier: "small" },
      },
    ]);
    script.set("two lines", [
      { name: "update_agent", arguments: { agent: "lead", role: "a\nb" } },
    ]);

    await ask(cradle, lead.id, "blank");
    await ask(cradle, lead.id, "two lines");

    expect(toolResults.map((result) => result.split(":")[0])).toEqual([
      "Invalid arguments",
      "Invalid arguments",
    ]);
    expect((await cradle.agents.listAll()).map((agent) => agent.slug)).toEqual([
      "lead",
    ]);
    expect((await cradle.agents.lead()).role).toBe(lead.role);
  });

  it("lets the lead create, update, archive and revive agents", async () => {
    const cradle = newProcess();
    const lead = await cradle.agents.lead();
    script.set("hire", [
      {
        name: "create_agent",
        arguments: {
          name: "Reviewer",
          role: "Reviews code",
          instructions: "Be strict.",
          tier: "small",
        },
      },
    ]);
    script.set("rename", [
      {
        name: "update_agent",
        arguments: { agent: "reviewer", name: "Code Reviewer" },
      },
    ]);
    script.set("pause", [
      { name: "archive_agent", arguments: { agent: "reviewer" } },
    ]);
    script.set("resume", [
      { name: "revive_agent", arguments: { agent: "reviewer" } },
    ]);
    script.set("retire yourself", [
      { name: "archive_agent", arguments: { agent: "lead" } },
    ]);

    await ask(cradle, lead.id, "hire");
    const created = (await cradle.agents.getBySlug("reviewer"))._unsafeUnwrap();
    expect(created).toMatchObject({
      name: "Reviewer",
      role: "Reviews code",
      instructions: "Be strict.",
      tier: "small",
    });
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining([
        "list_agents",
        "create_agent",
        "update_agent",
        "archive_agent",
        "revive_agent",
      ]),
    );

    await ask(cradle, lead.id, "rename");
    expect((await cradle.agents.get(created.id))._unsafeUnwrap().name).toBe(
      "Code Reviewer",
    );

    await ask(cradle, lead.id, "pause");
    expect(
      (await cradle.agents.get(created.id))._unsafeUnwrap().archivedAt,
    ).not.toBeNull();

    await ask(cradle, lead.id, "resume");
    expect(
      (await cradle.agents.get(created.id))._unsafeUnwrap().archivedAt,
    ).toBeNull();

    await ask(cradle, lead.id, "retire yourself");
    expect(toolResults.at(-1)).toBe("The lead cannot be archived.");
  });
});
