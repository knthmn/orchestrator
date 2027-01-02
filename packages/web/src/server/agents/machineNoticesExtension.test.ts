import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { TestLocalRunner } from "@/server/machines/testLocalRunner";
import type { AgentRow } from "@/server/services/AgentService";
import { newAgentProcess } from "@/server/testAgents";
import {
  chatMessages,
  type FakeEndpoint,
  lastToolResult,
  startFakeEndpoint,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

describe("machine notices", () => {
  const { getContainer } = useTestDependencies();
  let process: ReturnType<typeof newAgentProcess>;
  let endpoint: FakeEndpoint;
  let agent: AgentRow;
  let result = "";

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        if (chatMessages(body).at(-1)?.role === "tool") {
          result = lastToolResult(body) ?? "";
          return "Done";
        }
        return {
          toolCalls: [{ name: "bash", arguments: { command: "echo output" } }],
        };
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

  async function runCommand() {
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

  it("starts the next command's result with the notice, once", async () => {
    const runner = process.cradle.runner as TestLocalRunner;
    runner.notices.set(agent.id, "The machine was killed.");
    expect(await runCommand()).toMatch(/^The machine was killed\.\s+output/);
    expect(await runCommand()).toMatch(/^output/);
  });
});
