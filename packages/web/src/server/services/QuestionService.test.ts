import { call } from "@orpc/server";
import { eq, isNotNull } from "drizzle-orm";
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
import { userTable } from "@/server/database/auth.schema";
import { deskMessageTable } from "@/server/database/message.schema";
import { desksRouter } from "@/server/endpoints/desks.router";
import { newAgentProcess } from "@/server/testAgents";
import {
  type FakeEndpoint,
  lastUserMessage,
  startFakeEndpoint,
  useEndpointAsMediumTier,
} from "@/server/testFakeEndpoint";
import { useTestDependencies } from "@/server/testUtils";

const ann = { userId: "user-ann", name: "Ann" };
const ben = { userId: "user-ben", name: "Ben" };

describe("QuestionService", () => {
  const { getContainer } = useTestDependencies();
  const processes: ReturnType<typeof newAgentProcess>[] = [];
  let endpoint: FakeEndpoint;
  const received: string[] = [];
  const hold = { next: false, release: () => {}, started: () => {} };

  beforeAll(async () => {
    endpoint = await startFakeEndpoint({
      answer: async (body) => {
        received.push(lastUserMessage(body));
        if (!hold.next) return "Noted.";
        hold.next = false;
        hold.started();
        await new Promise<void>((resolve) => {
          hold.release = resolve;
        });
        return "Done holding.";
      },
    });
    await useEndpointAsMediumTier(getContainer().cradle, endpoint);
    for (const person of [ann, ben]) {
      await getContainer()
        .cradle.database.insert(userTable)
        .values({
          id: person.userId,
          name: person.name,
          email: `${person.userId}@example.com`,
          emailVerified: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
    }
  });

  afterEach(async () => {
    hold.next = false;
    hold.release();
    received.length = 0;
    await Promise.all(processes.splice(0).map((process) => process.close()));
    await getContainer()
      .cradle.database.delete(agentTable)
      .where(isNotNull(agentTable.id));
  });

  afterAll(async () => {
    await endpoint.close();
  });

  function newProcess(): Cradle {
    const process = newAgentProcess(getContainer().cradle);
    processes.push(process);
    return process.cradle;
  }

  async function newAgent(cradle: Cradle) {
    return (
      await cradle.agents.create({
        name: `Asker ${String(Math.random()).slice(2, 8)}`,
        role: "",
        instructions: "",
        tier: "medium",
      })
    )._unsafeUnwrap();
  }

  async function ask(cradle: Cradle, agentId: string, question: string) {
    return (
      await cradle.questions.ask(agentId, {
        question,
        options: ["Squash", "Rebase"],
        freeText: true,
        quotes: [],
        requestId: question,
      })
    )._unsafeUnwrap();
  }

  async function settled(
    cradle: Cradle,
    agentId: string,
    submissionId: number,
  ) {
    const controller = new AbortController();
    const stream = (
      await cradle.desks.events(agentId, controller.signal)
    )._unsafeUnwrap();
    for await (const batch of stream) {
      const done = batch.some(
        (event) =>
          event.type === "submission" &&
          event.record.id === submissionId &&
          ["done", "unanswered"].includes(event.record.status),
      );
      if (done) {
        controller.abort();
        return;
      }
    }
  }

  const context = (cradle: Cradle, person: typeof ann) => ({
    context: {
      headers: new Headers(),
      cradle: new Proxy({} as Cradle, {
        get: (_target, name: keyof Cradle) =>
          name === "auth"
            ? {
                api: {
                  getSession: () =>
                    Promise.resolve({
                      user: {
                        id: person.userId,
                        name: person.name,
                        email: "x@example.com",
                      },
                      session: { id: "s" },
                    }),
                },
              }
            : cradle[name],
      }),
    },
  });

  it("sends the first answer to the agent, stamped with the question, and refuses a second", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "Squash or rebase?");
    const id = Number(question.id.slice(1));

    const [first, second] = await Promise.all([
      cradle.questions.answer(agent.id, id, ann, {
        text: "Squash",
        requestId: "a1",
      }),
      cradle.questions.answer(agent.id, id, ben, {
        text: "Rebase",
        requestId: "b1",
      }),
    ]);

    const results = [first, second];
    const winner = results.find((result) => result.isOk());
    const loser = results.find((result) => result.isErr());
    expect(winner).toBeDefined();
    expect(loser?._unsafeUnwrapErr()).toMatchObject({
      type: "QUESTION_CLOSED",
      data: { state: "answered" },
    });
    await settled(cradle, agent.id, winner?._unsafeUnwrap().submissionId ?? 0);
    const [stored] = await cradle.questions.list(agent.id);
    expect(stored).toMatchObject({ state: "answered" });
    expect(received.at(-1)).toMatch(
      new RegExp(
        `^\\[message m\\d+ from (Ann|Ben), answer to question ${question.id}\\]`,
      ),
    );
    expect(received.at(-1)).toContain(
      `[question ${question.id} that you asked]`,
    );
    expect(received.at(-1)).toContain("Squash or rebase?");
  });

  it("answers the question the composer showed, and tells a late answerer who answered first", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const older = await ask(cradle, agent.id, "Older question?");
    const newer = await ask(cradle, agent.id, "Newer question?");

    const sent = await call(
      desksRouter.send,
      {
        agentId: agent.id,
        content: "Squash",
        requestId: "c1",
        answers: newer.id,
      },
      context(cradle, ann),
    );
    await settled(cradle, agent.id, sent.submissionId);
    const late = call(
      desksRouter.send,
      {
        agentId: agent.id,
        content: "Rebase",
        requestId: "c2",
        answers: newer.id,
      },
      context(cradle, ben),
    );
    const after = await cradle.questions.list(agent.id);

    expect(after.find((item) => item.id === newer.id)).toMatchObject({
      state: "answered",
      answeredBy: "Ann",
      answer: "Squash",
    });
    expect(after.find((item) => item.id === older.id)?.state).toBe("open");
    await expect(late).rejects.toMatchObject({
      code: "QUESTION_CLOSED",
      data: { state: "answered", answeredBy: "Ann" },
    });

    const plain = await call(
      desksRouter.send,
      { agentId: agent.id, content: "thanks", requestId: "c3" },
      context(cradle, ann),
    );
    await settled(cradle, agent.id, plain.submissionId);
    const [row] = await cradle.database
      .select()
      .from(deskMessageTable)
      .where(eq(deskMessageTable.requestId, "c3"));
    expect(row?.answersQuestionId).toBeNull();
    expect(
      (await cradle.questions.list(agent.id)).find(
        (item) => item.id === older.id,
      )?.state,
    ).toBe("open");
  });

  it("does not close another question when an answer is sent again with the same request id", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const first = await ask(cradle, agent.id, "First?");
    const second = await ask(cradle, agent.id, "Second?");

    const once = await cradle.questions.answer(
      agent.id,
      Number(second.id.slice(1)),
      ann,
      { text: "yes", requestId: "same" },
    );
    const again = await cradle.questions.answer(
      agent.id,
      Number(second.id.slice(1)),
      ann,
      { text: "yes", requestId: "same" },
    );
    const misdirected = await cradle.questions.answer(
      agent.id,
      Number(first.id.slice(1)),
      ann,
      { text: "yes", requestId: "same" },
    );

    expect(again._unsafeUnwrap().messageId).toBe(
      once._unsafeUnwrap().messageId,
    );
    expect(misdirected._unsafeUnwrapErr()).toMatchObject({
      type: "QUESTION_CLOSED",
    });
    expect(
      (await cradle.questions.list(agent.id)).find(
        (item) => item.id === first.id,
      )?.state,
    ).toBe("open");
  });

  it("delivers an answer into the run that is going on, quoting the question", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "Keep going?");
    const started = new Promise<void>((resolve) => {
      hold.started = resolve;
    });
    hold.next = true;
    (
      await cradle.desks.send(agent.id, {
        content: "start work",
        requestId: "busy",
        from: { type: "user", ...ann },
      })
    )._unsafeUnwrap();
    await started;

    const answered = await cradle.questions.answer(
      agent.id,
      Number(question.id.slice(1)),
      ben,
      { text: "yes, keep going", requestId: "during" },
    );
    expect(answered.isOk()).toBe(true);
    hold.release();

    await expect
      .poll(
        () =>
          received.some(
            (message) =>
              message.includes(`answer to question ${question.id}]`) &&
              message.includes("yes, keep going") &&
              message.includes("Keep going?"),
          ),
        { timeout: 15_000 },
      )
      .toBe(true);
  });

  it("passes the chosen delivery on with an answer, and opens the question again when Stop takes the answer back", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "Wait for me?");
    const started = new Promise<void>((resolve) => {
      hold.started = resolve;
    });
    hold.next = true;
    (
      await cradle.desks.send(agent.id, {
        content: "start work",
        requestId: "busy2",
        from: { type: "user", ...ann },
      })
    )._unsafeUnwrap();
    await started;
    const send = vi.spyOn(cradle.desks, "send");

    const answered = await call(
      desksRouter.send,
      {
        agentId: agent.id,
        content: "later is fine",
        requestId: "queued",
        answers: question.id,
        delivery: "followUp",
      },
      context(cradle, ben),
    );
    expect(send).toHaveBeenCalledWith(
      agent.id,
      expect.objectContaining({ delivery: "followUp" }),
    );
    send.mockRestore();
    expect(answered.submissionId).toBeGreaterThan(0);
    expect((await cradle.questions.list(agent.id))[0]?.state).toBe("answered");

    const stopped = await call(
      desksRouter.stop,
      { agentId: agent.id },
      context(cradle, ben),
    );
    hold.release();

    expect(stopped.withdrawn.map((item) => item.text)).toContain(
      "later is fine",
    );
    expect((await cradle.questions.list(agent.id))[0]).toMatchObject({
      state: "open",
      answeredBy: null,
      answer: null,
    });
  });

  it("opens the question again when the answer cannot be sent", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "Send fails?");

    const answer = await cradle.questions.answer(
      agent.id,
      Number(question.id.slice(1)),
      ann,
      {
        text: "with a file",
        requestId: "f1",
        attachmentIds: ["00000000-0000-4000-8000-0000000000aa"],
      },
    );

    expect(answer._unsafeUnwrapErr()).toMatchObject({
      type: "ATTACHMENT_NOT_FOUND",
    });
    expect((await cradle.questions.list(agent.id))[0]).toMatchObject({
      state: "open",
      answeredBy: null,
      answer: null,
    });
  });

  it("withdraws the question when the agent is archived while the answer is sent", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "Archived meanwhile?");
    const send = cradle.desks.send.bind(cradle.desks);
    const spy = vi
      .spyOn(cradle.desks, "send")
      .mockImplementationOnce(async (...args) => {
        await cradle.agents.archive(agent.id);
        return send(...args);
      });

    const answer = await cradle.questions.answer(
      agent.id,
      Number(question.id.slice(1)),
      ann,
      { text: "too late", requestId: "z1" },
    );
    spy.mockRestore();

    expect(answer._unsafeUnwrapErr()).toMatchObject({ type: "AGENT_ARCHIVED" });
    expect((await cradle.questions.list(agent.id))[0]).toMatchObject({
      state: "withdrawn",
      answeredBy: null,
    });
  });

  it("refuses answers to withdrawn questions and withdraws open ones on archive", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const withdrawn = await ask(cradle, agent.id, "Withdrawn?");
    const open = await ask(cradle, agent.id, "Still open?");
    await cradle.questions.withdraw(agent.id, Number(withdrawn.id.slice(1)));

    const answer = await cradle.questions.answer(
      agent.id,
      Number(withdrawn.id.slice(1)),
      ann,
      { text: "yes", requestId: "w1" },
    );
    await cradle.agents.archive(agent.id);

    expect(answer._unsafeUnwrapErr()).toMatchObject({
      type: "QUESTION_CLOSED",
      data: { state: "withdrawn" },
    });
    expect(
      (await cradle.questions.list(agent.id)).find(
        (item) => item.id === open.id,
      )?.state,
    ).toBe("withdrawn");
  });

  it("takes only one of the options for a buttons-only question, also from the composer", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = (
      await cradle.questions.ask(agent.id, {
        question: "Squash or rebase?",
        options: ["Squash", "Rebase"],
        freeText: false,
        quotes: [],
        requestId: "buttons",
      })
    )._unsafeUnwrap();

    const typed = call(
      desksRouter.send,
      {
        agentId: agent.id,
        content: "whatever",
        requestId: "b1",
        answers: question.id,
      },
      context(cradle, ann),
    );
    await expect(typed).rejects.toMatchObject({ code: "ANSWER_NOT_AN_OPTION" });
    expect((await cradle.questions.list(agent.id))[0]?.state).toBe("open");

    const clicked = await cradle.questions.answer(
      agent.id,
      Number(question.id.slice(1)),
      ann,
      { text: "Rebase", requestId: "b2" },
    );
    expect(clicked.isOk()).toBe(true);
  });

  it("tells a person whose first attempt is still being sent to wait, not that someone answered first", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "In flight?");
    const id = Number(question.id.slice(1));
    const send = cradle.desks.send.bind(cradle.desks);
    let release = () => {};
    const spy = vi
      .spyOn(cradle.desks, "send")
      .mockImplementationOnce(async (...args) => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return send(...args);
      });

    const first = cradle.questions.answer(agent.id, id, ann, {
      text: "yes",
      requestId: "f1",
    });
    await vi.waitFor(() => {
      expect(spy).toHaveBeenCalled();
    });
    const retry = await cradle.questions.answer(agent.id, id, ann, {
      text: "yes",
      requestId: "f1",
    });
    release();
    spy.mockRestore();

    expect(retry._unsafeUnwrapErr()).toEqual({ type: "STILL_SENDING" });
    expect((await first).isOk()).toBe(true);
  });

  it("refuses an answer without text", async () => {
    const cradle = newProcess();
    const agent = await newAgent(cradle);
    const question = await ask(cradle, agent.id, "Files only?");

    const filesOnly = call(
      desksRouter.send,
      {
        agentId: agent.id,
        content: "",
        requestId: "e1",
        answers: question.id,
        attachmentIds: ["00000000-0000-4000-8000-0000000000bb"],
      },
      context(cradle, ann),
    );

    await expect(filesOnly).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("lists open questions of active agents across agents, newest first", async () => {
    const cradle = newProcess();
    const first = await newAgent(cradle);
    const second = await newAgent(cradle);
    const archived = await newAgent(cradle);
    const older = await ask(cradle, first.id, "Older?");
    const answered = await ask(cradle, first.id, "Answered?");
    const newer = await ask(cradle, second.id, "Newer?");
    await ask(cradle, archived.id, "From an archived agent?");
    await cradle.questions.answer(first.id, Number(answered.id.slice(1)), ann, {
      text: "done",
      requestId: "l1",
    });
    await cradle.agents.archive(archived.id);

    const { questions: open, total } = await cradle.questions.openQuestions();

    expect(open.map((question) => question.id)).toEqual([newer.id, older.id]);
    expect(total).toBe(2);
    expect(open[0]).toMatchObject({
      agentId: second.id,
      agentName: second.name,
      agentSlug: second.slug,
      scopeId: second.scopeId,
    });
  });

  it("refuses to answer another agent's question", async () => {
    const cradle = newProcess();
    const asker = await newAgent(cradle);
    const other = await newAgent(cradle);
    const question = await ask(cradle, asker.id, "Mine?");

    const answer = await cradle.questions.answer(
      other.id,
      Number(question.id.slice(1)),
      ann,
      { text: "no", requestId: "x1" },
    );

    expect(answer._unsafeUnwrapErr()).toEqual({ type: "QUESTION_NOT_FOUND" });
  });
});
