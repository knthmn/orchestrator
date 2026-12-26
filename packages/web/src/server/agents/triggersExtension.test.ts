import { randomUUID } from "node:crypto";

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

import type { Cradle } from "@/server/cradle";
import { agentTable } from "@/server/database/agent.schema";
import { triggerTable } from "@/server/database/trigger.schema";
import { webhookRequestTable } from "@/server/database/webhook.schema";
import { scheduleRunKey } from "@/server/services/TriggerService";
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

const script = new Map<string, FakeToolCall[]>();

describe("trigger tools", () => {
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
    await database.delete(triggerTable).where(isNotNull(triggerTable.id));
    await database.delete(agentTable).where(isNotNull(agentTable.id));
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

  it("lets an agent set a reminder for itself, list, test and delete its triggers", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();

    script.set("remind", [
      {
        name: "create_trigger",
        arguments: {
          name: "check-ci",
          in_minutes: 30,
          message: "Check the CI of PR 12",
        },
      },
    ]);
    const before = Date.now();
    await ask(cradle, agent.id, "remind");
    expect(systemText(endpoint.bodies.at(-1))).toContain("## Triggers");
    const created = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    expect(created.targets.map((target) => target.id)).toEqual([agent.id]);
    expect(created.createdBy).toEqual({ type: "agent", agentId: agent.id });
    expect(created.nextRunAt?.getTime()).toBeGreaterThanOrEqual(
      before + 29 * 60_000,
    );

    script.set("list", [{ name: "list_triggers", arguments: {} }]);
    await ask(cradle, agent.id, "list");
    expect(toolResults.at(-1)).toContain('"name": "check-ci"');

    script.set("try", [
      {
        name: "test_trigger",
        arguments: {
          name: "check-ci",
          handler:
            "function handle(e, t) { return { messages: [{ text: 'hi ' + t.name }] }; }",
        },
      },
    ]);
    await ask(cradle, agent.id, "try");
    expect(toolResults.at(-1)).toContain("hi check-ci");

    script.set("bad", [
      {
        name: "update_trigger",
        arguments: { name: "check-ci", handler: "function nope( {" },
      },
    ]);
    await ask(cradle, agent.id, "bad");
    expect(toolResults.at(-1)).toContain("The handler does not load");

    script.set("cancel", [
      { name: "delete_trigger", arguments: { name: "check-ci" } },
    ]);
    await ask(cradle, agent.id, "cancel");
    expect((await cradle.triggers.getByName("check-ci")).isErr()).toBe(true);
  });

  describe("one-off times", () => {
    const now = new Date("2027-03-01T00:00:00Z");

    afterEach(() => {
      vi.useRealTimers();
    });

    async function setup() {
      vi.useFakeTimers({ now, toFake: ["Date"] });
      const cradle = newProcess();
      const agent = (
        await cradle.agents.create({
          name: "Planner",
          role: "",
          instructions: "",
        })
      )._unsafeUnwrap();
      async function call(name: string, args: Record<string, unknown>) {
        const request = `${name}-${String(script.size)}`;
        script.set(request, [{ name, arguments: args }]);
        await ask(cradle, agent.id, request);
        return toolResults.pop();
      }
      return { cradle, call };
    }

    it.each(["2027-03-14T17:00+11:00", "2027-03-14T06:00:00Z"])(
      "schedules %s at the same instant on all three tools",
      async (at) => {
        const { call } = await setup();
        const name = "standup";
        const message = "Prepare notes";
        const expected = "2027-03-14T06:00:00.000Z";
        expect(
          await call("create_trigger", {
            name,
            message,
            at,
            time_zone: "America/New_York",
          }),
        ).toContain(expected);
        expect(
          await call("update_trigger", { name, in_minutes: 30 }),
        ).toContain("2027-03-01T00:30:00.000Z");
        expect(
          await call("update_trigger", {
            name,
            at,
            time_zone: "Australia/Sydney",
          }),
        ).toContain(expected);
        expect(await call("remind_me", { message, at })).toContain(expected);
      },
    );

    it.each([
      "2027-03-14",
      "2027-03-14T17:00",
      "2027-03-14T17:00:00",
      "2027-02-30T10:00:00Z",
    ])("rejects %s before creating or editing a trigger", async (at) => {
      const { cradle, call } = await setup();
      const name = "standup";
      await call("create_trigger", {
        name,
        message: "Original",
        in_minutes: 30,
      });
      const original = (await cradle.triggers.getByName(name))._unsafeUnwrap();
      const input = {
        at,
        time_zone: "Australia/Sydney",
        message: "Replacement",
      };
      const example = "Z or a UTC offset, such as 2027-03-14T17:00:00+11:00";
      expect(
        await call("create_trigger", { name: "other", ...input }),
      ).toContain(example);
      expect((await cradle.triggers.getByName("other")).isErr()).toBe(true);
      expect(await call("update_trigger", { name, ...input })).toContain(
        example,
      );
      expect((await cradle.triggers.getByName(name))._unsafeUnwrap()).toEqual(
        original,
      );
    });

    it("keeps the 366-day cap specific to reminders", async () => {
      const { cradle, call } = await setup();
      const at = new Date(now.getTime() + 367 * 86_400_000).toISOString();
      const message = "Review the roadmap";
      await call("create_trigger", { name: "roadmap", at, message });
      expect(
        (await cradle.triggers.getByName("roadmap"))._unsafeUnwrap().nextRunAt,
      ).toEqual(new Date(at));
      expect(await call("remind_me", { message, at })).toContain(
        "more than 366 days",
      );
    });
  });

  it("lets an agent schedule a done one-off trigger again, and explains a name clash", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    script.set("remind", [
      {
        name: "create_trigger",
        arguments: { name: "check-ci", in_minutes: 1, message: "Check CI" },
      },
    ]);
    await ask(cradle, agent.id, "remind");
    const created = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    const runAt = created.nextRunAt ?? new Date();
    const ran = await cradle.triggers.fire(
      created,
      {
        type: "schedule",
        time: runAt.toISOString(),
        scheduledFor: runAt.toISOString(),
      },
      scheduleRunKey(runAt),
    );
    expect(ran.status).toBe("delivered");
    await cradle.triggers.advance(created, runAt, runAt);

    script.set("list", [{ name: "list_triggers", arguments: {} }]);
    await ask(cradle, agent.id, "list");
    expect(toolResults.at(-1)).toContain('"done": true');

    script.set("edit", [
      {
        name: "update_trigger",
        arguments: { name: "check-ci", message: "Check CI again" },
      },
    ]);
    await ask(cradle, agent.id, "edit");
    expect(toolResults.at(-1)).toContain('"done": true');
    const edited = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    expect(edited.message).toBe("Check CI again");
    expect(edited.nextRunAt).toBeNull();

    script.set("hold", [
      {
        name: "update_trigger",
        arguments: {
          name: "check-ci",
          message: "Check CI twice",
          paused: true,
        },
      },
    ]);
    await ask(cradle, agent.id, "hold");
    expect(toolResults.at(-1)).toContain(
      "Not paused: this one-off trigger is done",
    );
    expect(toolResults.at(-1)).toContain('"done": true');
    const held = (await cradle.triggers.getByName("check-ci"))._unsafeUnwrap();
    expect(held.message).toBe("Check CI twice");
    expect(held.pausedAt).toBeNull();

    script.set("again", [
      {
        name: "create_trigger",
        arguments: { name: "check-ci", in_minutes: 5, message: "Check CI" },
      },
    ]);
    await ask(cradle, agent.id, "again");
    expect(toolResults.at(-1)).toContain(
      "A done one-off trigger already has that name",
    );

    const other = (
      await cradle.agents.create({
        name: "Ops",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    script.set("clash", [
      {
        name: "create_trigger",
        arguments: { name: "check-ci", in_minutes: 5, message: "Mine" },
      },
    ]);
    await ask(cradle, other.id, "clash");
    expect(toolResults.at(-1)).toContain(
      "Another trigger already has that name.",
    );
    expect(toolResults.at(-1)).not.toContain("done");

    script.set("live", [
      {
        name: "create_trigger",
        arguments: { name: "nightly", cron: "0 2 * * *", message: "Build" },
      },
    ]);
    await ask(cradle, agent.id, "live");
    script.set("live again", [
      {
        name: "create_trigger",
        arguments: { name: "nightly", cron: "0 3 * * *", message: "Build" },
      },
    ]);
    await ask(cradle, agent.id, "live again");
    expect(toolResults.at(-1)).toContain(
      "Another trigger already has that name.",
    );

    const before = Date.now();
    script.set("later", [
      {
        name: "update_trigger",
        arguments: { name: "check-ci", in_minutes: 30 },
      },
    ]);
    await ask(cradle, agent.id, "later");
    expect(toolResults.at(-1)).toContain('"done": false');
    const rescheduled = (
      await cradle.triggers.getByName("check-ci")
    )._unsafeUnwrap();
    expect(rescheduled.id).toBe(created.id);
    expect(rescheduled.nextRunAt?.getTime()).toBeGreaterThanOrEqual(
      before + 29 * 60_000,
    );
  });

  it("refuses triggers that do not target the agent", async () => {
    const cradle = newProcess();
    const dev = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const ops = (
      await cradle.agents.create({
        name: "Ops",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    const opsOnly = (
      await cradle.triggers.create(
        {
          name: "ops-only",
          kind: "schedule",
          webhook: null,
          schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
          targetIds: [ops.id],
          message: "hi",
          handler: null,
          allowedHosts: [],
          secretKeys: [],
        },
        { type: "user", userId: "u", name: "Ann" },
      )
    )._unsafeUnwrap();

    script.set("steal", [
      { name: "delete_trigger", arguments: { name: "ops-only" } },
    ]);
    await ask(cradle, dev.id, "steal");
    expect(toolResults.at(-1)).toContain("You have no trigger named ops-only");
    expect((await cradle.triggers.getByName("ops-only")).isOk()).toBe(true);

    const run = await cradle.triggers.fire(
      opsOnly,
      {
        type: "schedule",
        time: "2026-01-01T09:00:00.000Z",
        scheduledFor: "2026-01-01T09:00:00.000Z",
      },
      "schedule:test",
    );
    script.set("peek", [
      { name: "get_trigger_run", arguments: { id: run.id } },
    ]);
    await ask(cradle, dev.id, "peek");
    expect(toolResults.at(-1)).toContain("No run has that ID");
    script.set("mine", [{ name: "list_triggers", arguments: {} }]);
    await ask(cradle, dev.id, "mine");
    expect(toolResults.at(-1)).toContain("No triggers target you.");
  });

  it("lets an agent read the requests of a webhook, but not create one", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({ name: "Dev", role: "", instructions: "" })
    )._unsafeUnwrap();
    script.set("direct", [
      {
        name: "create_trigger",
        arguments: {
          name: "github",
          kind: "webhook",
          handler: "function handle() { return { messages: [] }; }",
        },
      },
    ]);
    await ask(cradle, agent.id, "direct");
    expect(toolResults.at(-1)).toContain(
      "Ask a person or an administrator by message",
    );
    expect((await cradle.triggers.getByName("github")).isErr()).toBe(true);

    const created = (
      await cradle.triggers.create(
        {
          name: "github",
          kind: "webhook",
          schedule: null,
          webhook: {
            purpose: "Pushes",
            maxBodyBytes: 1024,
            maxRequestsPerHour: 60,
            signingSecret: { type: "none" },
          },
          targetIds: [agent.id],
          message: null,
          handler: "function handle() { return { messages: [] }; }",
          allowedHosts: [],
          secretKeys: [],
        },
        from,
      )
    )._unsafeUnwrap();

    const requestId = randomUUID();
    await cradle.database.insert(webhookRequestTable).values({
      id: requestId,
      triggerId: created.id,
      receivedAt: new Date(),
      method: "POST",
      query: "?a=1",
      headers: [["x-event", "push"]],
      body: Buffer.from('{"ref":"main"}'),
      bodySize: 14,
    });
    script.set("requests", [
      { name: "list_webhook_requests", arguments: { name: "github" } },
    ]);
    await ask(cradle, agent.id, "requests");
    expect(toolResults.at(-1)).toContain(requestId);
    script.set("read", [
      { name: "get_webhook_request", arguments: { id: requestId } },
    ]);
    await ask(cradle, agent.id, "read");
    expect(toolResults.at(-1)).toContain(`<<<untrusted ${requestId}`);
    expect(toolResults.at(-1)).toContain('{"ref":"main"}');
  });

  it.each(["person", "agent"])(
    "refuses to edit, pause, test or delete a webhook that a %s owns",
    async (owner) => {
      const cradle = newProcess();
      const agent = (
        await cradle.agents.create({ name: "Dev", role: "", instructions: "" })
      )._unsafeUnwrap();
      const created = (
        await cradle.triggers.create(
          {
            name: "github",
            kind: "webhook",
            schedule: null,
            webhook: {
              purpose: "Pushes",
              maxBodyBytes: 1024,
              maxRequestsPerHour: 60,
              signingSecret: { type: "none" },
            },
            targetIds: [agent.id],
            message: null,
            handler: "function handle() { return { messages: [] }; }",
            allowedHosts: [],
            secretKeys: [],
          },
          owner === "agent" ? { type: "agent", agentId: agent.id } : from,
        )
      )._unsafeUnwrap();
      expect(created.ownerAgentId).toBe(owner === "agent" ? agent.id : null);

      const refuse = async (calls: FakeToolCall[]) => {
        for (const [index, call] of calls.entries()) {
          const prompt = `refused ${call.name} ${String(index)}`;
          script.set(prompt, [call]);
          await ask(cradle, agent.id, prompt);
          expect(toolResults.at(-1)).toContain("Only people");
        }
      };
      await refuse([
        { name: "test_trigger", arguments: { name: "github" } },
        { name: "delete_trigger", arguments: { name: "github" } },
        { name: "update_trigger", arguments: { name: "github", paused: true } },
        {
          name: "update_trigger",
          arguments: {
            name: "github",
            handler: "function handle() { return { messages: [], state: 1 }; }",
          },
        },
      ]);
      expect(
        (await cradle.triggers.get(created.id))._unsafeUnwrap(),
      ).toMatchObject({ pausedAt: null, handler: created.handler });

      (await cradle.triggers.pause(created.id))._unsafeUnwrap();
      await refuse([
        {
          name: "update_trigger",
          arguments: { name: "github", paused: false },
        },
      ]);
      expect(
        (await cradle.triggers.get(created.id))._unsafeUnwrap().pausedAt,
      ).not.toBeNull();
    },
  );

  it("lets any agent set a secret value without seeing it again", async () => {
    const cradle = newProcess();
    const agent = (
      await cradle.agents.create({
        name: "Dev",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    script.set("store", [
      {
        name: "set_secret_value",
        arguments: { key: "slack-signing", value: "abc-secret-123" },
      },
    ]);
    await ask(cradle, agent.id, "store");
    expect(toolResults.at(-1)).toBe("Set the value of slack-signing.");
    const secret = (await cradle.secrets.find("slack-signing"))._unsafeUnwrap();
    expect(secret.valueSetAt).not.toBeNull();
  });
});
