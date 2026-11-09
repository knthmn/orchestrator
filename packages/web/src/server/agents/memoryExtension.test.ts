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
import { memoryEntryTable } from "@/server/database/memory.schema";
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

describe("memory tools", () => {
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
      .cradle.database.delete(memoryEntryTable)
      .where(isNotNull(memoryEntryTable.id));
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

  async function newAgent(cradle: Cradle, name: string) {
    return (
      await cradle.agents.create({
        name,
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
  }

  it("lets agents add, find, update and remove shared entries", async () => {
    const cradle = newProcess();
    const writer = await newAgent(cradle, "Web Dev");
    const reader = await newAgent(cradle, "Reviewer");

    script.set("remember", [
      {
        name: "memory_add",
        arguments: { category: "convention", content: "Run vp check first." },
      },
    ]);
    await ask(cradle, writer.id, "remember");
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining([
        "memory_search",
        "memory_add",
        "memory_update",
        "memory_remove",
      ]),
    );
    const [entry] = await cradle.memory.search({ limit: 10 });
    expect(entry).toMatchObject({
      category: "convention",
      content: "Run vp check first.",
      createdBy: { type: "agent", agentId: writer.id, name: "Web Dev" },
    });
    if (entry === undefined) throw new Error("The entry is missing");

    await processes.at(-1)?.close();
    const restarted = newProcess();
    script.set("recall", [
      { name: "memory_search", arguments: { query: "check" } },
    ]);
    await ask(restarted, reader.id, "recall");
    expect(toolResults.at(-1)).toContain("Run vp check first.");
    expect(JSON.parse(toolResults.at(-1) ?? "[]")).toMatchObject([
      { writtenBy: { type: "agent", name: "Web Dev" } },
    ]);
    expect(toolResults.at(-1)).toContain(entry.id);

    script.set("fix", [
      {
        name: "memory_update",
        arguments: { id: entry.id, content: "Run vp check and vp test." },
      },
    ]);
    await ask(restarted, reader.id, "fix");
    expect(
      (await restarted.memory.get(entry.id))._unsafeUnwrap(),
    ).toMatchObject({
      content: "Run vp check and vp test.",
      updatedBy: { type: "agent", agentId: reader.id },
    });

    script.set("forget", [
      { name: "memory_remove", arguments: { id: entry.id } },
    ]);
    await ask(restarted, writer.id, "forget");
    expect((await restarted.memory.get(entry.id)).isErr()).toBe(true);

    script.set("forget again", [
      { name: "memory_remove", arguments: { id: entry.id } },
    ]);
    await ask(restarted, writer.id, "forget again");
    expect(toolResults.at(-1)).toBe(
      "No memory entry has that ID. Use memory_search to find its ID.",
    );
  });

  it("refuses empty text and empty changes", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle, "Web Dev");
    const entry = await cradle.memory.add(
      { category: "fact", content: "Keep me." },
      { agentId: agent.id },
    );
    script.set("blank", [
      { name: "memory_add", arguments: { category: "fact", content: "   " } },
    ]);
    script.set("blank update", [
      { name: "memory_update", arguments: { id: entry.id, content: " " } },
    ]);
    script.set("no change", [
      { name: "memory_update", arguments: { id: entry.id } },
    ]);

    await ask(cradle, agent.id, "blank");
    expect(toolResults.at(-1)).toBe("The text of an entry cannot be empty.");
    await ask(cradle, agent.id, "blank update");
    expect(toolResults.at(-1)).toBe("The text of an entry cannot be empty.");
    await ask(cradle, agent.id, "no change");
    expect(toolResults.at(-1)).toBe(
      "Pass a new text, a new category, or both.",
    );
    expect(
      (await cradle.memory.search({ limit: 10 })).map((item) => item.content),
    ).toEqual(["Keep me."]);
  });

  it("gives the lead the memory tools", async () => {
    const cradle = newProcess();
    const lead = (await cradle.agents.rootDefault())._unsafeUnwrap();
    script.set("look", [{ name: "memory_search", arguments: {} }]);
    await ask(cradle, lead.id, "look");
    expect(toolResults.at(-1)).toBe("No memory entries match.");
    expect(offeredTools(endpoint.bodies.at(-1))).toEqual(
      expect.arrayContaining(["memory_search", "create_agent"]),
    );
  });
});
