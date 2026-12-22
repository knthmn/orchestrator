import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { AgentRow } from "@/server/services/AgentService";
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

describe("reminder tools", () => {
  const { getContainer } = useTestDependencies();
  let process: ReturnType<typeof newAgentProcess>;
  let endpoint: FakeEndpoint;
  let agent: AgentRow;
  let call: FakeToolCall | undefined;
  let result = "";

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        if (chatMessages(body).at(-1)?.role === "tool") {
          result = lastToolResult(body) ?? "";
          return "Done";
        }
        const next = call;
        call = undefined;
        return next === undefined ? "Done" : { toolCalls: [next] };
      },
    });
    await useEndpointAsPool(getContainer().cradle, endpoint);
    process = newAgentProcess(getContainer().cradle);
    agent = (
      await process.cradle.agents.create({
        name: "Web Dev",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
  });

  afterAll(async () => {
    await process.close();
    await endpoint.close();
  });

  async function use(name: string, args: Record<string, unknown>) {
    call = { name, arguments: args };
    result = "";
    const { desks } = process.cradle;
    const sent = (
      await desks.send(agent.id, {
        content: "Go",
        requestId: crypto.randomUUID(),
        from: { type: "user", userId: "user-1", name: "Ann" },
      })
    )._unsafeUnwrap();
    (await desks.settled(agent.id, sent.submissionId))._unsafeUnwrap();
    return result;
  }

  it("sets, lists and cancels a reminder", async () => {
    const dueAt = new Date(Date.now() + 86_400_000);
    const local = new Date(dueAt.getTime() + 11 * 3_600_000);
    const created = JSON.parse(
      await use("remind_me", {
        message: " Check the CI of PR 12 ",
        at: local.toISOString().replace("Z", "+11:00"),
      }),
    ) as { id: string };
    expect(created).toMatchObject({
      at: dueAt.toISOString(),
      message: "Check the CI of PR 12",
    });
    expect(systemText(endpoint.bodies.at(-1))).toContain("## Reminders");
    expect(await use("list_reminders", {})).toContain(created.id);
    expect(await use("cancel_reminder", { id: created.id })).toBe("Cancelled.");
    expect(await use("list_reminders", {})).toBe(
      "You have no pending reminders.",
    );
  });

  it("says how to fix a time it refuses", async () => {
    expect(
      await use("remind_me", { message: "Go", at: "2027-03-14T17:00:00" }),
    ).toContain("with Z or a UTC offset");
    expect(await use("remind_me", { message: "Go" })).toContain(
      "exactly one of at and in_minutes",
    );
    expect(await process.cradle.reminders.list(agent.id)).toEqual([]);
  });

  it("puts a due reminder on the desk and refuses to cancel it afterwards", async () => {
    const { id } = JSON.parse(
      await use("remind_me", { message: "Read the report", in_minutes: 1 }),
    ) as { id: string };
    await process.cradle.triggerScheduler.tick(new Date(Date.now() + 61_000));
    await expect
      .poll(() => lastUserText(endpoint.bodies.at(-1)))
      .toMatch(/Read the report/);
    expect(JSON.stringify(endpoint.bodies.at(-1))).toMatch(
      /\[message m\d+ from reminder, /,
    );
    expect(await use("cancel_reminder", { id })).toContain("already delivered");
  });
});
