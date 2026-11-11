import type { SubmissionRecord } from "@earendil-works/pi-durable";
import { eq, isNotNull } from "drizzle-orm";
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
import { scopeTable } from "@/server/database/scope.schema";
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
      scopeId: writer.scopeId,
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
      { scope: "organization", writtenBy: { type: "agent", name: "Web Dev" } },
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
    const entry = (
      await cradle.memory.add(
        {
          scopeId: agent.scopeId,
          category: "fact",
          content: "Keep me.",
        },
        { agentId: agent.id },
      )
    )._unsafeUnwrap();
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

  it("keeps entries in scopes and limits writes to the agent's scope", async () => {
    const cradle = newProcess();
    const root = await cradle.scopes.root();
    const team = (
      await cradle.scopes.create({ name: "Web", parentId: root.id })
    )._unsafeUnwrap();
    const other = (
      await cradle.scopes.create({ name: "Ops", parentId: root.id })
    )._unsafeUnwrap();
    const worker = await newAgent(cradle, "Worker", team.id);
    const manager = await newAgent(cradle, "Manager", team.id);
    await cradle.database
      .update(agentTable)
      .set({ managesScope: true })
      .where(eq(agentTable.id, manager.id));
    const lead = (await cradle.agents.rootDefault())._unsafeUnwrap();
    const entry = async (scopeId: string, content: string) =>
      (
        await cradle.memory.add(
          { scopeId, category: "fact", content },
          { agentId: lead.id },
        )
      )._unsafeUnwrap();
    const top = await entry(root.id, "Top fact.");
    const own = await entry(team.id, "Team fact.");
    const hidden = await entry(other.id, "Ops fact.");

    const run = async (
      agentId: string,
      asked: string,
      call: FakeToolCall,
    ): Promise<string | undefined> => {
      script.set(asked, [call]);
      await ask(cradle, agentId, asked);
      return toolResults.at(-1);
    };

    const found = JSON.parse(
      (await run(worker.id, "look around", {
        name: "memory_search",
        arguments: {},
      })) ?? "[]",
    ) as { id: string; scope: string }[];
    expect(
      found
        .map(({ id, scope }) => ({ id, scope }))
        .sort((a, b) => a.scope.localeCompare(b.scope)),
    ).toEqual([
      { id: top.id, scope: "organization" },
      { id: own.id, scope: "web" },
    ]);

    const added = JSON.parse(
      (await run(worker.id, "note it", {
        name: "memory_add",
        arguments: { category: "fact", content: "Worker fact." },
      })) ?? "{}",
    ) as { id: string; scope: string };
    expect(added.scope).toBe("web");
    expect((await cradle.memory.get(added.id))._unsafeUnwrap().scopeId).toBe(
      team.id,
    );

    const refusal =
      "The scope Organization (@organization) is above yours, so you cannot";
    for (const agent of [worker, manager]) {
      expect(
        await run(agent.id, `note it at the top ${agent.slug}`, {
          name: "memory_add",
          arguments: {
            category: "fact",
            content: "Up high.",
            scope: "organization",
          },
        }),
      ).toContain(`${refusal} add entries to it.`);
    }
    expect(
      await run(worker.id, "fix the top", {
        name: "memory_update",
        arguments: { id: top.id, content: "Changed." },
      }),
    ).toContain(`${refusal} change its entries.`);
    expect(
      await run(worker.id, "drop the top", {
        name: "memory_remove",
        arguments: { id: top.id },
      }),
    ).toContain(`${refusal} remove its entries.`);
    expect((await cradle.memory.get(top.id))._unsafeUnwrap().content).toBe(
      "Top fact.",
    );

    const missing =
      "No memory entry has that ID. Use memory_search to find its ID.";
    expect(
      await run(worker.id, "fix ops", {
        name: "memory_update",
        arguments: { id: hidden.id, content: "Changed." },
      }),
    ).toBe(missing);
    expect(
      await run(worker.id, "drop ops", {
        name: "memory_remove",
        arguments: { id: hidden.id },
      }),
    ).toBe(missing);
    expect(
      await run(worker.id, "note it in ops", {
        name: "memory_add",
        arguments: { category: "fact", content: "Ops.", scope: other.slug },
      }),
    ).toBe(
      "No scope with that slug is yours or above yours. Use list_scopes to see the slugs.",
    );

    await run(worker.id, "fix own", {
      name: "memory_update",
      arguments: { id: own.id, content: "Team fact, fixed." },
    });
    expect((await cradle.memory.get(own.id))._unsafeUnwrap().content).toBe(
      "Team fact, fixed.",
    );
    await run(worker.id, "drop own", {
      name: "memory_remove",
      arguments: { id: own.id },
    });
    expect((await cradle.memory.get(own.id)).isErr()).toBe(true);

    await run(lead.id, "fix the top as lead", {
      name: "memory_update",
      arguments: { id: top.id, content: "Top fact, fixed." },
    });
    expect((await cradle.memory.get(top.id))._unsafeUnwrap().content).toBe(
      "Top fact, fixed.",
    );
    const leadAdded = JSON.parse(
      (await run(lead.id, "note it as lead", {
        name: "memory_add",
        arguments: {
          category: "fact",
          content: "Lead fact.",
          scope: "organization",
        },
      })) ?? "{}",
    ) as { scope: string };
    expect(leadAdded.scope).toBe("organization");
    const leadView = JSON.parse(
      (await run(lead.id, "look as lead", {
        name: "memory_search",
        arguments: {},
      })) ?? "[]",
    ) as { scope: string }[];
    expect(leadView.every((item) => item.scope === "organization")).toBe(true);
  });
});
