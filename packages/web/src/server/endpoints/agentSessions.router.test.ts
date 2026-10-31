import { call } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { AgentSessionEventBatch } from "@/definitions/agentSession.defn";
import type { Cradle } from "@/server/cradle";
import { agentSessionsRouter as router } from "@/server/endpoints/agentSessions.router";
import {
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

describe("agentSessions router", () => {
  const { getContainer } = useTestDependencies();
  let endpoint: FakeEndpoint;

  const context = () => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve({
                    user: { id: "user-1" },
                    session: { id: "session-1" },
                  }),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => `Echo: ${lastUserText(body)}`,
    });
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
  });

  afterAll(async () => {
    const { agentSessions, durableStorage } = getContainer().cradle;
    await agentSessions.close();
    await durableStorage.close();
    await endpoint.close();
  });

  it("streams the answer to a message", async () => {
    const { id } = await call(router.create, undefined, context());
    const controller = new AbortController();
    const events = await call(
      router.events,
      { sessionId: id },
      { ...context(), signal: controller.signal },
    );

    const { submissionId } = await call(
      router.send,
      { sessionId: id, content: "hello" },
      context(),
    );
    const batches: AgentSessionEventBatch[] = [];
    for await (const batch of events) {
      batches.push(batch);
      const settled = batch.some(
        (event) =>
          event.type === "submission" &&
          event.record.id === submissionId &&
          event.record.status === "done",
      );
      if (settled) break;
    }
    controller.abort();

    const answers = batches
      .flat()
      .flatMap((event) => (event.type === "message_end" ? [event.entry] : []))
      .flatMap((entry) => entry.model ?? [])
      .flatMap((message) =>
        message.role === "assistant" ? message.content : [],
      )
      .flatMap((block) => (block.type === "text" ? [block.text] : []));
    expect(answers).toEqual(["Echo: hello"]);
  });

  it("refuses an unknown session", async () => {
    await expect(
      call(
        router.send,
        {
          sessionId: "00000000-0000-4000-8000-000000000000",
          content: "hello",
        },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SESSION_NOT_FOUND" });
  });
});
