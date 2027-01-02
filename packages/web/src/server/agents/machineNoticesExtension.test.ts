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
  let command = "echo output";

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        if (chatMessages(body).at(-1)?.role === "tool") {
          result = lastToolResult(body) ?? "";
          return "Done";
        }
        return {
          toolCalls: [{ name: "bash", arguments: { command } }],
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

  it("adds the notice to the next command's result, once", async () => {
    const runner = process.cradle.runner as TestLocalRunner;
    runner.notices.set(agent.id, "The machine was killed.");
    expect(await runCommand()).toMatch(
      /^output\s+<harness>\n\[warn\] The machine was killed\./,
    );
    expect(await runCommand()).not.toContain("The machine was killed.");
  });

  it("keeps the notice when the output is cut", async () => {
    const runner = process.cradle.runner as TestLocalRunner;
    runner.notices.set(agent.id, "The machine was killed.");
    command = "seq 1 50000";
    const cut = await runCommand();
    expect(cut).toContain("50000");
    expect(cut).not.toMatch(/^1\n2\n/);
    expect(cut).toContain("The machine was killed.");
  });
});
