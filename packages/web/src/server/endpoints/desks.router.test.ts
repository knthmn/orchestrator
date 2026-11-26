import { call } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { DeskEvent } from "@/definitions/desk.defn";
import type { Cradle } from "@/server/cradle";
import { desksRouter as router } from "@/server/endpoints/desks.router";
import {
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

describe("desks router", () => {
  const { getContainer } = useTestDependencies();
  let endpoint: FakeEndpoint;
  let leadId = "";
  let holdNext = false;
  let release = () => {};

  const context = (signedIn = true) => {
    const container = getContainer();
    const cradle = new Proxy({} as Cradle, {
      get: (_target, name: keyof Cradle) =>
        name === "auth"
          ? {
              api: {
                getSession: () =>
                  Promise.resolve(
                    signedIn
                      ? {
                          user: {
                            id: "user-1",
                            name: "Ann",
                            email: "ann@example.com",
                          },
                          session: { id: "session-1" },
                        }
                      : null,
                  ),
              },
            }
          : container.resolve(name),
    });
    return { context: { headers: new Headers(), cradle } };
  };

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: (body) => {
        const text = `Echo: ${lastUserText(body)}`;
        if (!holdNext) return text;
        holdNext = false;
        return (async function* () {
          yield "Partial ";
          await new Promise<void>((resolve) => {
            release = resolve;
          });
          yield text;
        })();
      },
    });
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
    leadId = (await getContainer().cradle.agents.rootDefault())._unsafeUnwrap()
      .id;
  });

  afterAll(async () => {
    release();
    const { agentSessions, durableStorage } = getContainer().cradle;
    await agentSessions.close();
    await durableStorage.close();
    await endpoint.close();
  });

  async function* watch(signal: AbortSignal) {
    const batches = await call(
      router.events,
      { agentId: leadId },
      { ...context(), signal },
    );
    for await (const batch of batches) yield* batch;
  }

  async function until(
    events: AsyncGenerator<DeskEvent>,
    found: (event: DeskEvent) => boolean,
  ) {
    const seen: DeskEvent[] = [];
    for (;;) {
      const next = await events.next();
      if (next.done === true) throw new Error("The event stream ended");
      seen.push(next.value);
      if (found(next.value)) return seen;
    }
  }

  const settled = (submissionId: number) => (event: DeskEvent) =>
    event.type === "submission" &&
    event.record.id === submissionId &&
    (event.record.status === "done" || event.record.status === "unanswered");

  it("streams the answer to a message", async () => {
    const controller = new AbortController();
    const events = watch(controller.signal);
    await until(events, (event) => event.type === "snapshot");

    const { submissionId } = await call(
      router.send,
      { agentId: leadId, content: "hello", requestId: "request-1" },
      context(),
    );
    const seen = await until(events, settled(submissionId));
    controller.abort();

    const entries = seen.flatMap((event) =>
      event.type === "message_end" ? [event.entry] : [],
    );
    expect(
      entries.find((entry) => entry.kind === "desk.message"),
    ).toMatchObject({
      data: { from: { type: "user", userId: "user-1", name: "Ann" } },
    });
    const answers = entries
      .flatMap((entry) => entry.model ?? [])
      .flatMap((message) =>
        message.role === "assistant" ? message.content : [],
      )
      .flatMap((block) => (block.type === "text" ? [block.text] : []));
    expect(answers).toEqual(["Echo: hello"]);
  });

  it("stops the current answer", async () => {
    const controller = new AbortController();
    const events = watch(controller.signal);
    await until(events, (event) => event.type === "snapshot");
    holdNext = true;

    const { submissionId } = await call(
      router.send,
      { agentId: leadId, content: "wait", requestId: "request-2" },
      context(),
    );
    await until(
      events,
      (event) =>
        event.type === "message_start" && event.message.role === "assistant",
    );
    await call(router.stop, { agentId: leadId }, context());
    const seen = await until(events, settled(submissionId));
    controller.abort();

    expect(seen.at(-1)).toMatchObject({
      record: { status: "unanswered", reason: "aborted" },
    });
  });

  it("queues a message as a steer by default or as a follow-up on request", async () => {
    const controller = new AbortController();
    const events = watch(controller.signal);
    await until(events, (event) => event.type === "snapshot");
    holdNext = true;

    const first = await call(
      router.send,
      { agentId: leadId, content: "busy", requestId: "request-3" },
      context(),
    );
    await until(
      events,
      (event) =>
        event.type === "message_start" && event.message.role === "assistant",
    );
    await call(
      router.send,
      { agentId: leadId, content: "now", requestId: "request-4" },
      context(),
    );
    await call(
      router.send,
      {
        agentId: leadId,
        content: "later",
        requestId: "request-5",
        delivery: "followUp",
      },
      context(),
    );
    const queued = await until(
      events,
      (event) => event.type === "queue" && event.items.length === 2,
    );
    release();
    await until(events, settled(first.submissionId));
    controller.abort();

    const last = queued.at(-1);
    expect(last?.type === "queue" ? last.items : []).toMatchObject([
      { text: "now", delivery: "steer" },
      { text: "later", delivery: "followUp" },
    ]);
  });

  it("refuses a caller who is not signed in", async () => {
    await expect(
      call(
        router.send,
        { agentId: leadId, content: "hello", requestId: "request-3" },
        context(false),
      ),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.events, { agentId: leadId }, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      call(router.stop, { agentId: leadId }, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("refuses an unknown agent", async () => {
    await expect(
      call(
        router.stop,
        { agentId: "00000000-0000-4000-8000-000000000000" },
        context(),
      ),
    ).rejects.toMatchObject({ code: "AGENT_NOT_FOUND" });
  });
});
