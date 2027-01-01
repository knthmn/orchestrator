import { call } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import type { DeskUpdate } from "@/definitions/desk.defn";
import type { Cradle } from "@/server/cradle";
import { desksRouter as router } from "@/server/endpoints/desks.router";
import {
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  useEndpointAsPool,
} from "@/server/testFakeEndpoint";
import {
  firstDeskUpdate,
  seededAgent,
  useTestDependencies,
} from "@/server/testUtils";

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
    await useEndpointAsPool(getContainer().cradle, endpoint);
    leadId = (await seededAgent(getContainer().cradle)).id;
  });

  afterAll(async () => {
    release();
    const { agentSessions, durableStorage } = getContainer().cradle;
    await agentSessions.close();
    await durableStorage.close();
    await endpoint.close();
  });

  it("lists only attention details and agent identity, without any reply history", async () => {
    const { attention } = getContainer().cradle;
    const lead = await seededAgent(getContainer().cradle);
    const flag = await attention.require(lead.id, "Check the build");
    try {
      await expect(
        call(router.attention, undefined, context()),
      ).resolves.toEqual({
        entries: [{ ...flag, agentName: lead.name, scopeId: lead.scopeId }],
      });
    } finally {
      await attention.clear(lead.id);
    }
  });

  it("reads usage without opening a session and rejects unauthenticated callers", async () => {
    expect(
      await call(router.subagentUsage, { agentId: leadId }, context()),
    ).toEqual({ parentTotalTokens: 0, subagents: [] });
    await expect(
      call(router.subagentUsage, { agentId: leadId }, context(false)),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  async function watch(signal: AbortSignal) {
    const updates = await call(
      router.updates,
      { agentId: leadId },
      { ...context(), signal },
    );
    await updates.next();
    return updates;
  }

  async function until(
    updates: AsyncIterator<DeskUpdate>,
    found: (update: DeskUpdate) => boolean,
  ) {
    const seen: DeskUpdate[] = [];
    for (;;) {
      const next = await updates.next();
      if (next.done === true) throw new Error("The updates ended");
      seen.push(next.value);
      if (found(next.value)) return seen;
    }
  }

  const answering = (update: DeskUpdate) =>
    update.live.generation?.message !== undefined;

  const settled = async (submissionId: number) =>
    (
      await getContainer().cradle.desks.settled(leadId, submissionId)
    )._unsafeUnwrap();

  it("streams the answer to a message", async () => {
    const controller = new AbortController();
    const updates = await watch(controller.signal);

    const { submissionId } = await call(
      router.send,
      { agentId: leadId, content: "hello", requestId: "request-1" },
      context(),
    );
    const seen = await until(updates, (update) =>
      update.entries.some((entry) => entry.kind === "pi.assistant"),
    );
    controller.abort();

    const entries = seen.flatMap((update) => update.entries);
    expect(
      entries.find((entry) => entry.kind === "desk.message"),
    ).toMatchObject({
      data: {
        from: { type: "user", userId: "user-1", name: "Ann (ann@example.com)" },
      },
    });
    const answers = entries
      .flatMap((entry) => entry.model ?? [])
      .flatMap((message) =>
        message.role === "assistant" ? message.content : [],
      )
      .flatMap((block) => (block.type === "text" ? [block.text] : []));
    expect(answers).toEqual(["Echo: hello"]);
    expect((await settled(submissionId)).status).toBe("done");
  });

  it("stops the current answer", async () => {
    const controller = new AbortController();
    const updates = await watch(controller.signal);
    holdNext = true;

    const { submissionId } = await call(
      router.send,
      { agentId: leadId, content: "wait", requestId: "request-2" },
      context(),
    );
    await until(updates, answering);
    await call(router.stop, { agentId: leadId }, context());
    controller.abort();

    expect(await settled(submissionId)).toMatchObject({
      status: "unanswered",
      reason: "aborted",
    });
  });

  it("queues a message as a steer by default or as a follow-up on request", async () => {
    const controller = new AbortController();
    const updates = await watch(controller.signal);
    holdNext = true;

    const first = await call(
      router.send,
      { agentId: leadId, content: "busy", requestId: "request-3" },
      context(),
    );
    await until(updates, answering);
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
    const queued = await until(updates, (update) => update.queue.length === 2);
    release();
    await settled(first.submissionId);
    controller.abort();

    expect(queued.at(-1)?.queue).toMatchObject([
      { text: "now", delivery: "steer" },
      { text: "later", delivery: "followUp" },
    ]);
  });

  it("pages the desk's history back to its first entry", async () => {
    const newest = (await firstDeskUpdate(getContainer().cradle, leadId))
      .entries;
    const last = newest.at(-1);
    if (last === undefined) throw new Error("No entries");

    const page = await call(
      router.history,
      { agentId: leadId, before: last.id },
      context(),
    );
    const first = newest[0];
    if (first === undefined) throw new Error("No entries");
    const start = await call(
      router.history,
      { agentId: leadId, before: first.id },
      context(),
    );

    expect(page.entries.map((entry) => entry.id)).toEqual(
      newest.slice(0, -1).map((entry) => entry.id),
    );
    expect(start).toEqual({ entries: [], hasEarlier: false });
  });

  it("refuses the history of a conversation that is no subagent of the desk", async () => {
    await expect(
      call(
        router.subagentHistory,
        { agentId: leadId, conversationId: 1, before: 10 },
        context(),
      ),
    ).rejects.toMatchObject({ code: "SUBAGENT_NOT_FOUND" });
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
      call(router.updates, { agentId: leadId }, context(false)),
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
