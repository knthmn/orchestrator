import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { newAgentProcess } from "@/server/testAgents";
import {
  lastUserText,
  startFakeEndpoint,
  useEndpointAsPool,
  type FakeEndpoint,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

describe("AttentionService last message", () => {
  const { getContainer } = useTestDependencies();
  let process: ReturnType<typeof newAgentProcess>;
  let endpoint: FakeEndpoint;
  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) =>
        lastUserText(body) === "quiet"
          ? " (no content)\n"
          : "I need the credential.\n\nhttps://example.com/",
    });
    await useEndpointAsPool(getContainer().cradle, endpoint);
    process = newAgentProcess(getContainer().cradle);
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await process.close();
    await endpoint.close();
  });

  it("shows the last visible answer, skips empty placeholders, and preserves its timestamp", async () => {
    vi.stubEnv("TZ", "Australia/Sydney");
    const { cradle } = process;
    const agent = (
      await cradle.agents.create({
        name: "Blocked",
        role: "",
        instructions: "",
      })
    )._unsafeUnwrap();
    await cradle.attention.require(agent.id, "Set a credential");
    expect((await cradle.attention.list())[0]?.lastMessage).toBeNull();
    const before = Date.now();
    for (const content of ["need key", "quiet"]) {
      const sent = (
        await cradle.desks.send(agent.id, {
          content,
          requestId: crypto.randomUUID(),
          from: { type: "user", userId: "ann", name: "Ann" },
        })
      )._unsafeUnwrap();
      (await cradle.desks.settled(agent.id, sent.submissionId))._unsafeUnwrap();
    }
    const [entry] = await cradle.attention.list();
    expect(entry?.lastMessage?.text).toBe(
      "I need the credential.\n\nhttps://example.com/",
    );
    expect(entry?.lastMessage?.at.getTime()).toBeGreaterThanOrEqual(before);
    expect(entry?.lastMessage?.at.getTime()).toBeLessThanOrEqual(Date.now());
    expect(entry?.lastReply?.name).toBe("Ann");
  });
});
