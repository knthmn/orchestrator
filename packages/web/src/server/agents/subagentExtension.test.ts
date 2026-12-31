import { randomUUID } from "node:crypto";

import type { EntryRecord } from "@earendil-works/pi-durable";
import { call } from "@orpc/server";
import { isNotNull } from "drizzle-orm";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import { SUBAGENT_REPORT_KIND } from "@/definitions/subagent.defn";
import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { desksRouter } from "@/server/endpoints/desks.router";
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
import {
  firstDeskUpdate,
  seededAgent,
  useTestDependencies,
} from "@/server/testUtils";

const from = { type: "user", userId: "user-1", name: "Ann" } as const;

const script = new Map<string, FakeToolCall[]>();
const childScript = new Map<string, FakeToolCall[]>();
const held = new Map<string, () => void>();
const holding = new Set<string>();
const deskHolding = new Set<string>();
const toolResults: string[] = [];

function subagentName(body: unknown): string | undefined {
  return /You are the subagent "([^"]+)"/.exec(systemText(body))?.[1];
}

function answer(body: unknown) {
  const answersTool = chatMessages(body).at(-1)?.role === "tool";
  const result = answersTool ? lastToolResult(body) : undefined;
  if (result !== undefined) {
    toolResults.push(result);
    return `ok: ${result}`;
  }
  const asked = lastUserText(body);
  const subagent = subagentName(body);
  if (subagent !== undefined) {
    const calls = childScript.get(asked);
    if (calls !== undefined) return { toolCalls: calls };
    if (holding.has(asked)) return heldAnswer(asked);
    return `Done: ${asked}`;
  }
  const calls = script.get(asked);
  if (calls !== undefined) return { toolCalls: calls };
  if (deskHolding.has(asked)) return heldAnswer(asked);
  return `Noted: ${asked}`;
}

async function* heldAnswer(asked: string) {
  yield "Working. ";
  await new Promise<void>((resolve) => {
    held.set(asked, resolve);
  });
  yield `Done: ${asked}`;
}

vi.setConfig({ testTimeout: 30_000 });

const eventually = <T>(check: () => T | Promise<T>) =>
  expect.poll(check, { timeout: 5000 });

describe("subagent tool", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  let smallEndpoint: FakeEndpoint;
  let smallPoolId: string;

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({ answer });
    smallEndpoint = await startFakeEndpoint({ answer });
    await useEndpointAsPool(getContainer().cradle, endpoint);
    smallPoolId = await useEndpointAsPool(
      getContainer().cradle,
      smallEndpoint,
      "small",
    );
  });

  afterEach(async () => {
    script.clear();
    childScript.clear();
    holding.clear();
    deskHolding.clear();
    for (const release of held.values()) release();
    held.clear();
    toolResults.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
  });

  afterAll(async () => {
    await endpoint.close();
    await smallEndpoint.close();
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
        requestId: randomUUID(),
        from,
      })
    )._unsafeUnwrap();
    return (
      await cradle.desks.settled(agentId, sent.submissionId)
    )._unsafeUnwrap();
  }

  async function deskEntries(cradle: Cradle, agentId: string) {
    return (await firstDeskUpdate(cradle, agentId)).entries;
  }

  const reports = (entries: readonly EntryRecord[]) =>
    entries.filter((entry) => entry.kind === SUBAGENT_REPORT_KIND);

  const offeredTools = (body: unknown) =>
    ((body as { tools?: { function: { name: string } }[] }).tools ?? []).map(
      (tool) => tool.function.name,
    );

  const childBodies = (source: FakeEndpoint, name: string) =>
    source.bodies.filter((body) => subagentName(body) === name);

  it("runs a subagent in the background and reports its result on the desk once", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("review the code");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: {
          action: "spawn",
          name: "reviewer",
          task: "review the code",
          pool: "small",
          tools: ["read"],
        },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    expect(toolResults.at(-1)).toContain("Started reviewer");
    await eventually(() => held.has("review the code")).toBe(true);
    const meanwhile = await ask(cradle, lead.id, "still there?");
    expect(meanwhile.status).toBe("done");

    held.get("review the code")?.();
    await eventually(
      async () => reports(await deskEntries(cradle, lead.id)).length,
    ).toBe(1);

    const [report] = reports(await deskEntries(cradle, lead.id));
    expect(report?.data).toMatchObject({
      name: "reviewer",
      status: "answered",
    });
    expect(JSON.stringify(report?.model)).toContain(
      "[subagent reviewer answered] Working. Done: review the code",
    );
    const [child] = childBodies(smallEndpoint, "reviewer");
    expect(systemText(child)).toContain("AGENTS.md and CLAUDE.md");
    expect(systemText(child)).toContain(
      "Trust the same repositories it trusts",
    );
    expect(systemText(child)).toContain(
      "the team of the agent that started you",
    );
    expect(offeredTools(child)).toEqual(["read"]);
    expect(childBodies(endpoint, "reviewer")).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(reports(await deskEntries(cradle, lead.id))).toHaveLength(1);
  });

  it("refuses to reset the machine while a subagent works", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("long task");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "worker", task: "long task" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() => held.has("long task")).toBe(true);

    expect(
      (
        await cradle.agents.resetMachine(lead.id, { deleteWork: true })
      )._unsafeUnwrapErr(),
    ).toEqual({ type: "AGENT_BUSY" });

    held.get("long task")?.();
    await eventually(
      async () => reports(await deskEntries(cradle, lead.id)).length,
    ).toBe(1);
    await eventually(async () =>
      (await cradle.agents.resetMachine(lead.id, { deleteWork: false })).isOk(),
    ).toBe(true);
  });

  it("refuses tools the agent does not have to give", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    script.set("delegate", [
      {
        name: "subagent",
        arguments: {
          action: "spawn",
          name: "helper",
          task: "help",
          tools: ["create_agent"],
        },
      },
    ]);

    await ask(cradle, lead.id, "delegate");

    expect(toolResults.at(-1)).toContain("You cannot give create_agent");
  });

  it("lists, stops, resumes and reads a subagent", async () => {
    const cradle = newProcess();
    const seeded = await seededAgent(cradle);
    const lead = (
      await cradle.agents.update(seeded.id, { poolId: smallPoolId })
    )._unsafeUnwrap();
    holding.add("long task");
    script.set("start", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "worker", task: "long task" },
      },
    ]);
    script.set("status", [{ name: "subagent", arguments: { action: "list" } }]);
    script.set("halt", [
      { name: "subagent", arguments: { action: "stop", name: "worker" } },
    ]);
    script.set("again", [
      {
        name: "subagent",
        arguments: { action: "send", name: "worker", message: "short task" },
      },
    ]);
    script.set("read", [
      { name: "subagent", arguments: { action: "transcript", name: "worker" } },
    ]);

    await ask(cradle, lead.id, "start");
    await eventually(() => held.has("long task")).toBe(true);
    await ask(cradle, lead.id, "status");
    expect(toolResults.at(-1)).toContain('"status": "working"');
    expect(toolResults.at(-1)).toContain('"pool": "small"');
    expect(toolResults.at(-1)).not.toContain(lead.poolId);
    expect(
      (await cradle.desks.subagents(lead.id))._unsafeUnwrap()[0]?.poolId,
    ).toBe(lead.poolId);
    await ask(cradle, lead.id, "halt");
    expect(toolResults.at(-1)).toContain("Stopped worker");
    await ask(cradle, lead.id, "again");
    await eventually(async () =>
      reports(await deskEntries(cradle, lead.id)).map((entry) => entry.data),
    ).toEqual([
      expect.objectContaining({
        status: "answered",
        text: "Done: short task",
      }),
    ]);
    await ask(cradle, lead.id, "read");

    expect(toolResults.at(-1)).toContain("[task] long task");
    expect(toolResults.at(-1)).toContain("Done: short task");
    await ask(cradle, lead.id, "status");
    expect(toolResults.at(-1)).toContain('"status": "idle"');
  });

  it("reports a subagent's own subagent to it, then its new answer to the desk", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "parent", task: "split the work" },
      },
    ]);
    childScript.set("split the work", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "child", task: "part one" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() =>
      childBodies(endpoint, "parent").some((body) =>
        lastUserText(body).includes("[subagent child answered] Done: part one"),
      ),
    ).toBe(true);

    await eventually(async () =>
      reports(await deskEntries(cradle, lead.id)).map((entry) => entry.data),
    ).toEqual([
      expect.objectContaining({
        name: "parent",
        text: expect.stringContaining("Started child") as unknown,
      }),
      expect.objectContaining({
        name: "parent",
        text: expect.stringContaining("Done: part one") as unknown,
      }),
    ]);
  });

  it("stops a subagent's own subagents when it is stopped", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("deep work");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "parent", task: "go deep" },
      },
    ]);
    childScript.set("go deep", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "child", task: "deep work" },
      },
    ]);
    script.set("halt", [
      { name: "subagent", arguments: { action: "stop", name: "parent" } },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() => held.has("deep work")).toBe(true);
    await ask(cradle, lead.id, "halt");
    const parentRequests = childBodies(endpoint, "parent").length;
    held.get("deep work")?.();
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(childBodies(endpoint, "parent")).toHaveLength(parentRequests);
    expect(
      (await cradle.desks.subagents(lead.id))
        ._unsafeUnwrap()
        .every((subagent) => subagent.status === "idle"),
    ).toBe(true);
  });

  it("stops a subagent's own subagents when the user stops it", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("inner work");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "outer", task: "nest" },
      },
    ]);
    childScript.set("nest", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "inner", task: "inner work" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() => held.has("inner work")).toBe(true);
    const outer = (await cradle.desks.subagents(lead.id))
      ._unsafeUnwrap()
      .find((subagent) => subagent.name === "outer");
    if (outer === undefined) throw new Error("No outer subagent");
    (
      await cradle.desks.stopSubagent(lead.id, outer.conversationId)
    )._unsafeUnwrap();

    await eventually(async () =>
      (await cradle.desks.subagents(lead.id))
        ._unsafeUnwrap()
        .every((subagent) => subagent.status === "idle"),
    ).toBe(true);
  });

  it("keeps one subagent when a turn spawns the same name twice", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "dup", task: "first" },
      },
      {
        name: "subagent",
        arguments: { action: "spawn", name: "dup", task: "second" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");

    const refusals = chatMessages(
      endpoint.bodies.findLast(
        (body) =>
          subagentName(body) === undefined &&
          chatMessages(body).at(-1)?.role === "tool",
      ),
    ).filter(
      (message) =>
        message.role === "tool" &&
        JSON.stringify(message.content).includes("dup already exists"),
    );
    expect(refusals).toHaveLength(1);
    expect(
      (await cradle.desks.subagents(lead.id))._unsafeUnwrap(),
    ).toHaveLength(1);
  });

  it("keeps a report that waited when the desk is stopped without starting the agent", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("background job");
    deskHolding.add("busy");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "bg", task: "background job" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() => held.has("background job")).toBe(true);
    void cradle.desks.send(lead.id, {
      content: "busy",
      requestId: randomUUID(),
      from,
    });
    await eventually(() => held.has("busy")).toBe(true);
    held.get("background job")?.();
    await eventually(async () =>
      (await cradle.agentSessions.queued(lead.deskSessionId))._unsafeUnwrap(),
    ).toHaveLength(1);
    const deskRequests = endpoint.bodies.filter(
      (body) => subagentName(body) === undefined,
    ).length;
    const withdrawn = (await cradle.desks.stop(lead.id))._unsafeUnwrap();
    held.get("busy")?.();

    expect(JSON.stringify(withdrawn)).not.toContain("[subagent bg");
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(
      endpoint.bodies.filter((body) => subagentName(body) === undefined),
    ).toHaveLength(deskRequests);
    await eventually(async () =>
      reports(await deskEntries(cradle, lead.id)).map((entry) => entry.data),
    ).toEqual([
      expect.objectContaining({
        name: "bg",
        status: "answered",
        text: "Working. Done: background job",
      }),
    ]);
    await ask(cradle, lead.id, "what came back?");
    const deskBodies = endpoint.bodies.filter(
      (body) => subagentName(body) === undefined,
    );
    expect(JSON.stringify(deskBodies.at(-1))).toContain(
      "[subagent bg answered] Working. Done: background job",
    );
  });

  it("offers a subagent the lead's tools except the agent and administrator tools", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    (
      await cradle.agents.setAdministrator(lead.id, true, {
        kind: "person",
        id: "user-1",
        name: "Ann",
      })
    )._unsafeUnwrap();
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "plain", task: "look around" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() => childBodies(endpoint, "plain").length).toBe(1);

    const offered = offeredTools(childBodies(endpoint, "plain")[0]);
    expect(offered).toContain("subagent");
    expect(offered).toContain("bash");
    for (const tool of [
      "list_agents",
      "send_message",
      "require_attention",
      "clear_attention",
      "create_agent",
      "update_agent",
      "archive_agent",
      "revive_agent",
      "reset_machine",
      "create_scope",
      "set_manages_scope",
      "get_scope_policy",
      "set_scope_instructions",
      "set_trust_policy",
      "publish_skill",
      "unpublish_skill",
      "save_skill",
      "delete_secret",
      "delete_secret_value",
      "set_secret_description",
      "update_scope",
      "delete_scope",
      "get_organization_instructions",
      "set_organization_instructions",
      "move_agent",
      "stop_agent",
      "list_all_triggers",
      "set_trigger_paused",
      "delete_any_trigger",
      "list_any_trigger_runs",
      "get_any_trigger_run",
      "set_event_agent",
      "list_object_owners",
      "remove_object_owner",
      "list_model_pools",
      "save_model_pool",
      "remove_model_connection",
    ]) {
      expect(offered).not.toContain(tool);
    }
  });

  it("reports once when a working subagent is steered", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("steady");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "steered", task: "steady" },
      },
    ]);
    script.set("nudge", [
      {
        name: "subagent",
        arguments: { action: "send", name: "steered", message: "also this" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await eventually(() => held.has("steady")).toBe(true);
    await ask(cradle, lead.id, "nudge");
    held.get("steady")?.();
    await eventually(
      async () => reports(await deskEntries(cradle, lead.id)).length,
    ).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const texts = reports(await deskEntries(cradle, lead.id)).map(
      (entry) => (entry.data as { text: string }).text,
    );
    expect(new Set(texts).size).toBe(texts.length);
    expect(texts.join(" ")).toContain("Done: steady");
  });

  it("keeps each agent's subagents to itself", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    const other = (
      await cradle.agents.create({
        name: "Other",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "mine", task: "quick" },
      },
    ]);
    script.set("peek", [
      {
        name: "subagent",
        arguments: { action: "send", name: "mine", message: "hi" },
      },
    ]);

    await ask(cradle, lead.id, "delegate");
    await ask(cradle, other.id, "peek");

    expect(toolResults.at(-1)).toContain("You have no subagent named mine");
  });

  it("delivers a subagent's result once after a restart", async () => {
    const before = newProcess();
    const lead = await seededAgent(before);
    holding.add("slow task");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "slow", task: "slow task" },
      },
    ]);
    await ask(before, lead.id, "delegate");
    await eventually(() => held.has("slow task")).toBe(true);

    await processes.splice(0)[0]?.close();
    holding.clear();
    held.get("slow task")?.();
    const after = newProcess();
    await after.agentSessions.resumeInterrupted();

    await eventually(
      async () => reports(await deskEntries(after, lead.id)).length,
    ).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const restarted = reports(await deskEntries(after, lead.id));
    expect(restarted).toHaveLength(1);
    expect(restarted[0]?.data).toMatchObject({
      name: "slow",
      status: "answered",
      text: "Done: slow task",
    });
  });

  it("lists, streams and stops subagents through the desk API", async () => {
    const cradle = newProcess();
    const lead = await seededAgent(cradle);
    holding.add("part one");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "parent", task: "split the work" },
      },
    ]);
    childScript.set("split the work", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "child", task: "part one" },
      },
    ]);
    const signedIn = {
      context: {
        headers: new Headers(),
        cradle: new Proxy({} as Cradle, {
          get: (_target, name: keyof Cradle) =>
            name === "auth"
              ? {
                  api: {
                    getSession: () =>
                      Promise.resolve({
                        user: { id: "user-1", name: "Ann", email: "a@b.c" },
                        session: { id: "session-1" },
                      }),
                  },
                }
              : cradle[name],
        }),
      },
    };

    await ask(cradle, lead.id, "delegate");
    await eventually(() => held.has("part one")).toBe(true);
    const listed = await call(
      desksRouter.subagents,
      { agentId: lead.id },
      signedIn,
    );
    const child = listed.subagents.find((item) => item.name === "child");
    const parent = listed.subagents.find((item) => item.name === "parent");
    expect(child).toMatchObject({
      status: "working",
      parentConversationId: parent?.conversationId,
    });
    if (child === undefined) throw new Error("No child");

    const controller = new AbortController();
    const updates = await call(
      desksRouter.subagentUpdates,
      { agentId: lead.id, conversationId: child.conversationId },
      { ...signedIn, signal: controller.signal },
    );
    const first = await updates.next();
    controller.abort();
    expect(JSON.stringify(first.value)).toContain("part one");

    await call(
      desksRouter.stopSubagent,
      { agentId: lead.id, conversationId: child.conversationId },
      signedIn,
    );
    await eventually(
      async () =>
        (await cradle.desks.subagents(lead.id))
          ._unsafeUnwrap()
          .find((item) => item.name === "child")?.status,
    ).toBe("idle");
    await expect(
      call(
        desksRouter.stopSubagent,
        { agentId: lead.id, conversationId: 999_999 },
        signedIn,
      ),
    ).rejects.toMatchObject({ code: "SUBAGENT_NOT_FOUND" });
  });

  it("stops an agent's subagents when it is archived", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Worker",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    holding.add("endless");
    script.set("delegate", [
      {
        name: "subagent",
        arguments: { action: "spawn", name: "busy", task: "endless" },
      },
    ]);
    await ask(cradle, agent.id, "delegate");
    await eventually(() => held.has("endless")).toBe(true);

    (await cradle.agents.archive(agent.id))._unsafeUnwrap();

    await eventually(
      async () =>
        (await cradle.desks.subagents(agent.id))._unsafeUnwrap()[0]?.status,
    ).toBe("idle");
  });
});
