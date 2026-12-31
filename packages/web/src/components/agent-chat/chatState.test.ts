import type { AssistantMessage } from "@earendil-works/pi-ai";
import type {
  EntryRecord,
  JsonObject,
  LiveState,
} from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import type { DeskQueuedMessage, DeskUpdate } from "@/definitions/desk.defn";

import {
  applyUpdate,
  type ChatState,
  chatMessages,
  initialChatState,
  windowOffset,
  prependHistory,
} from "./chatState";

const summary = (state: ChatState) =>
  chatMessages(state).map((message) => {
    switch (message.role) {
      case "user":
      case "agent":
        return { role: message.role, text: message.text };
      case "sent":
        return { role: "sent", to: message.to, text: message.text };
      case "assistant":
        return {
          role: "assistant",
          text: message.text,
          status: message.status,
        };
    }
  });

function connect(
  entries: EntryRecord[] = [],
  live: LiveState = {},
  hasEarlier = false,
  queue: DeskQueuedMessage[] = [],
): DeskUpdate {
  return { reset: true, replace: true, hasEarlier, entries, live, queue };
}

function change(
  entries: EntryRecord[] = [],
  live: LiveState = {},
  queue: DeskQueuedMessage[] = [],
): DeskUpdate {
  return {
    reset: false,
    replace: false,
    hasEarlier: false,
    entries,
    live,
    queue,
  };
}

const running = (inputs: number[] = []): LiveState =>
  ({ run: { taskId: 1, inputs, turns: 0 } }) as unknown as LiveState;

const writing = (message: AssistantMessage, inputs: number[] = []) =>
  ({
    ...running(inputs),
    generation: { attempt: 1, message },
  }) as unknown as LiveState;

const userEntry = (id: number, text: string): EntryRecord => ({
  id: id as EntryRecord["id"],
  conversationId: 1 as EntryRecord["conversationId"],
  kind: "desk.message",
  data: {
    from: { type: "user", userId: "user-1", name: "Ann" },
    sentAt: "2026-11-01T00:00:00.000Z",
  },
  model: [{ role: "user", content: text, timestamp: 0 }],
});

const queued = (submissionId: number, text: string): DeskQueuedMessage => ({
  submissionId,
  text,
  delivery: "steer",
});

const assistant = (
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"],
  errorMessage?: string,
): AssistantMessage => ({
  role: "assistant",
  content,
  api: "openai-completions",
  provider: "conn-test",
  model: "echo",
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason,
  timestamp: 0,
  ...(errorMessage === undefined ? {} : { errorMessage }),
});

const assistantEntry = (
  id: number,
  message: AssistantMessage,
): EntryRecord => ({
  id: id as EntryRecord["id"],
  conversationId: 1 as EntryRecord["conversationId"],
  kind: "pi.assistant",
  model: [message],
});

const textBlock = (text: string): AssistantMessage["content"] => [
  { type: "text", text },
];

const loaded = applyUpdate(initialChatState, connect());

const withEntries = (entries: EntryRecord[]) =>
  applyUpdate(loaded, change(entries));

describe("chat state", () => {
  it("shows a full turn with a queued message", () => {
    const one = userEntry(7, "one");
    const two = userEntry(10, "two");
    const steps = [
      connect(),
      change([one], running([8])),
      change([], writing(assistant(textBlock("Partial"), "pending"), [8]), [
        queued(9, "two"),
      ]),
      change(
        [
          assistantEntry(11, assistant(textBlock("Partial Echo: one"), "stop")),
          two,
        ],
        running([8, 9]),
      ),
      change([assistantEntry(12, assistant(textBlock("Echo: two"), "stop"))]),
    ];
    const states = steps.reduce<ChatState[]>(
      (all, update) => [
        ...all,
        applyUpdate(all.at(-1) ?? initialChatState, update),
      ],
      [],
    );
    const state = states.at(-1) ?? initialChatState;

    expect(summary(state)).toEqual([
      { role: "user", text: "one" },
      { role: "assistant", text: "Partial Echo: one", status: "done" },
      { role: "user", text: "two" },
      { role: "assistant", text: "Echo: two", status: "done" },
    ]);
    expect(state.running).toBe(false);
    expect(state.runEnded).toBe(true);
    expect(state.queue).toEqual([]);
    expect(states[2]?.queue.map((item) => item.text)).toEqual(["two"]);
    expect(summary(states[2] ?? initialChatState).at(-1)).toEqual({
      role: "assistant",
      text: "Partial",
      status: "writing",
    });
    expect(state.seenSubmissions).toEqual([8, 9]);
    expect(chatMessages(state)[0]).toMatchObject({
      from: { type: "user", userId: "user-1", name: "Ann" },
      sentAt: expect.any(String) as string,
    });
  });

  it("starts over from the newest entries when it connects again", () => {
    const before = applyUpdate(
      loaded,
      change([userEntry(7, "one")], running([8])),
    );

    const again = applyUpdate(before, connect([userEntry(9, "two")]));

    expect(summary(again)).toEqual([{ role: "user", text: "two" }]);
    expect(again.runEnded).toBe(false);
  });

  it("replaces the entries when the newest ones skip ahead, and still shows how the run ended", () => {
    const started = applyUpdate(
      loaded,
      change([userEntry(7, "one")], running([8])),
    );

    const state = applyUpdate(started, {
      reset: false,
      replace: true,
      hasEarlier: true,
      entries: [userEntry(90, "later")],
      live: {
        runFailure: { taskId: 2, inputs: [8], reason: "model_error" },
      } as unknown as LiveState,
      queue: [],
    });

    expect(summary(state)).toEqual([{ role: "user", text: "later" }]);
    expect(state.hasEarlier).toBe(true);
    expect(state.windowStart).toBe(90);
    expect(state.failure).toMatchObject({ reason: "model_error" });
    expect(state.runEnded).toBe(true);
  });

  it("adds entries only once", () => {
    const one = userEntry(7, "one");
    const state = applyUpdate(
      applyUpdate(loaded, change([one])),
      change([one]),
    );

    expect(state.entries).toHaveLength(1);
  });

  it("marks an answer that a restart cut off", () => {
    const state = applyUpdate(
      initialChatState,
      connect(
        [assistantEntry(5, assistant(textBlock("Part"), "aborted"))],
        writing(assistant(textBlock("Again"), "pending")),
      ),
    );

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Part", status: "interrupted" },
      { role: "assistant", text: "Again", status: "writing" },
    ]);
  });

  it("marks a cut-off part also once the new answer is done", () => {
    const state = applyUpdate(
      initialChatState,
      connect([
        assistantEntry(5, assistant(textBlock("Part"), "aborted")),
        assistantEntry(6, assistant(textBlock("Again"), "stop")),
      ]),
    );

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Part", status: "interrupted" },
      { role: "assistant", text: "Again", status: "done" },
    ]);
  });

  it("marks the last answer as cut off while its run goes on", () => {
    const state = applyUpdate(
      initialChatState,
      connect(
        [
          assistantEntry(5, assistant(textBlock("Part"), "aborted")),
          assistantEntry(6, assistant([], "error", "Overloaded")),
        ],
        running(),
      ),
    );

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Part", status: "interrupted" },
    ]);
  });

  it("hides a failed attempt that the model retried", () => {
    const state = applyUpdate(
      initialChatState,
      connect([
        assistantEntry(5, assistant([], "error", "Overloaded")),
        assistantEntry(6, assistant(textBlock("Answer"), "stop")),
      ]),
    );

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Answer", status: "done" },
    ]);
  });

  it("shows the answer being written", () => {
    const state = applyUpdate(
      loaded,
      change(
        [],
        writing(
          assistant(
            [
              { type: "thinking", thinking: "Let me think" },
              { type: "text", text: "Hello" },
            ],
            "pending",
          ),
        ),
      ),
    );

    expect(chatMessages(state)).toEqual([
      {
        role: "assistant",
        key: "live",
        text: "Hello",
        parts: [
          { type: "thinking", text: "Let me think" },
          { type: "text", text: "Hello" },
        ],
        toolCalls: 0,
        sentAt: undefined,
        status: "writing",
      },
    ]);
    expect(state.running).toBe(true);
  });

  it("shows the error of a failed answer", () => {
    const state = withEntries([
      assistantEntry(5, assistant([], "error", "Rate limited")),
    ]);

    expect(chatMessages(state)).toMatchObject([
      { role: "assistant", status: "error" },
    ]);
  });

  it("shows why a run that ends while the page is open got no answer", () => {
    const started = applyUpdate(loaded, change([], running([3])));
    const state = applyUpdate(
      started,
      change([], {
        runFailure: {
          taskId: 2 as never,
          inputs: [3 as never],
          reason: "no_model",
        },
      }),
    );

    expect(state.failure).toMatchObject({ reason: "no_model" });
    expect(state.seenSubmissions).toEqual([3]);
    const again = applyUpdate(state, change([], running([4])));
    expect(again.failure).toBeUndefined();
  });

  it("does not show a failure from before the page connected, or a stop", () => {
    const failure = (reason: "no_model" | "aborted") =>
      ({
        runFailure: { taskId: 2, inputs: [3], reason },
      }) as unknown as LiveState;

    expect(
      applyUpdate(initialChatState, connect([], failure("no_model"))).failure,
    ).toBeUndefined();
    expect(
      applyUpdate(
        applyUpdate(loaded, change([], running([3]))),
        change([], failure("aborted")),
      ).failure,
    ).toBeUndefined();
  });

  it("shows a retry until the next attempt starts", () => {
    const retrying = applyUpdate(
      loaded,
      change([], {
        ...running(),
        generation: { attempt: 1, retry: { at: 1000, error: "503" } },
      }),
    );
    expect(retrying.retry).toEqual({ attempt: 1 });

    const next = applyUpdate(
      retrying,
      change([], writing(assistant([], "pending"))),
    );
    expect(next.retry).toBeUndefined();
  });

  it("adds earlier entries before the loaded ones and keeps row keys", () => {
    const newest = applyUpdate(
      initialChatState,
      connect([userEntry(20, "newest")], {}, true),
    );
    expect(windowOffset(newest, chatMessages(newest))).toBe(0);

    const state = prependHistory(newest, 20 as never, {
      entries: [userEntry(5, "first"), userEntry(9, "second")],
      hasEarlier: false,
    });

    expect(summary(state)).toEqual([
      { role: "user", text: "first" },
      { role: "user", text: "second" },
      { role: "user", text: "newest" },
    ]);
    expect(state.hasEarlier).toBe(false);
    expect(windowOffset(state, chatMessages(state))).toBe(2);
  });

  it("drops earlier entries that arrive after the chat connected again", () => {
    const newest = applyUpdate(
      initialChatState,
      connect([userEntry(20, "newest")], {}, true),
    );
    const again = applyUpdate(
      newest,
      connect([userEntry(30, "later")], {}, true),
    );

    const state = prependHistory(again, 20 as never, {
      entries: [userEntry(5, "first")],
      hasEarlier: false,
    });

    expect(state).toBe(again);
  });

  const reportEntry = (id: number, data: JsonObject) =>
    ({
      id,
      conversationId: 1,
      kind: "subagent.report",
      data,
      model: [
        { role: "user", content: "[subagent reviewer ...] ...", timestamp: 0 },
      ],
    }) as unknown as EntryRecord;

  it("shows subagent reports as messages from the subagent", () => {
    const state = applyUpdate(
      initialChatState,
      connect([
        reportEntry(7, {
          name: "reviewer",
          conversationId: 9,
          status: "answered",
          text: "All good.",
        }),
        reportEntry(8, {
          name: "reviewer",
          conversationId: 9,
          status: "failed",
          reason: "run_failed",
          text: "",
        }),
      ]),
    );

    expect(chatMessages(state)).toEqual([
      {
        role: "subagent",
        key: "entry-7",
        name: "reviewer",
        status: "answered",
        text: "All good.",
      },
      {
        role: "subagent",
        key: "entry-8",
        name: "reviewer",
        status: "failed",
        text: "",
      },
    ]);
  });

  it("shows messages from agents and the messages the agent sent", () => {
    const deskMessage = (
      id: number,
      text: string,
      data: unknown,
    ): EntryRecord => ({
      id: id as EntryRecord["id"],
      conversationId: 1 as EntryRecord["conversationId"],
      kind: "desk.message",
      data: data as never,
      model: [{ role: "user", content: text, timestamp: 0 }],
    });
    const bob = {
      type: "agent",
      agentId: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
      name: "Bob",
    };
    const state = withEntries([
      deskMessage(1, "[message from Ann]\n\nask bob", {
        from: { type: "user", userId: "user-1", name: "Ann" },
        sentAt: "2026-11-01T00:00:00.000Z",
        prefix: "[message from Ann]",
      }),
      assistantEntry(
        2,
        assistant(
          [
            {
              type: "toolCall",
              id: "call-1",
              name: "send_message",
              arguments: { to: "bob", text: "please review" },
            },
            {
              type: "toolCall",
              id: "call-2",
              name: "send_message",
              arguments: { to: "nobody", text: "hi" },
            },
          ],
          "toolUse",
        ),
      ),
      {
        id: 3 as EntryRecord["id"],
        conversationId: 1 as EntryRecord["conversationId"],
        kind: "pi.tool-result",
        model: [
          {
            role: "toolResult",
            toolCallId: "call-2",
            toolName: "send_message",
            content: [{ type: "text", text: "No agent has that slug." }],
            isError: true,
            timestamp: 0,
          },
        ],
      },
      assistantEntry(
        5,
        assistant(
          [
            {
              type: "toolCall",
              id: "call-3",
              name: "send_message",
              arguments: { to: "bob", text: "cut off" },
            },
          ],
          "aborted",
        ),
      ),
      {
        id: 6 as EntryRecord["id"],
        conversationId: 1 as EntryRecord["conversationId"],
        kind: "pi.tool-result",
        model: [
          {
            role: "toolResult",
            toolCallId: "call-1",
            toolName: "send_message",
            content: [{ type: "text", text: "Sent to Bob (@bob)." }],
            details: {
              text: "original review request",
              quotes: ["m7"],
              attachments: [
                {
                  id: "11111111-1111-4111-8111-111111111111",
                  name: "a.txt",
                  mimeType: "text/plain",
                  size: 1,
                },
              ],
            },
            isError: false,
            timestamp: 0,
          },
        ],
      },
      deskMessage(4, "[message from Bob (@bob)]\n\nlooks good", {
        from: bob,
        sentAt: "2026-11-01T00:00:00.000Z",
        prefix: "[message from Bob (@bob)]",
      }),
    ]);

    expect(summary(state)).toEqual([
      { role: "user", text: "ask bob" },
      { role: "sent", to: "bob", text: "original review request" },
      { role: "sent", to: "nobody", text: "hi" },
      { role: "assistant", text: "", status: "stopped" },
      { role: "agent", text: "looks good" },
    ]);
    expect(chatMessages(state)).toMatchObject([
      {},
      {
        status: "sent",
        error: undefined,
        quotes: ["m7"],
        attachments: [{ name: "a.txt" }],
      },
      { status: "failed", error: "No agent has that slug." },
      {},
      { from: bob },
    ]);
  });
  it("shows tool calls in order with their running, done and failed states", () => {
    const toolResult = (
      id: number,
      toolCallId: string,
      text: string,
      isError: boolean,
    ): EntryRecord => ({
      id: id as EntryRecord["id"],
      conversationId: 1 as EntryRecord["conversationId"],
      kind: "pi.tool-result",
      model: [
        {
          role: "toolResult",
          toolCallId,
          toolName: "bash",
          content: [{ type: "text", text }],
          isError,
          timestamp: 0,
        },
      ],
    });
    const state = withEntries([
      assistantEntry(
        2,
        assistant(
          [
            { type: "thinking", thinking: "Look first" },
            { type: "text", text: "Checking." },
            {
              type: "toolCall",
              id: "call-1",
              name: "bash",
              arguments: { command: "ls" },
            },
            {
              type: "toolCall",
              id: "call-2",
              name: "bash",
              arguments: { command: "nope" },
            },
            {
              type: "toolCall",
              id: "call-3",
              name: "read",
              arguments: { path: "a.txt" },
            },
            {
              type: "toolCall",
              id: "call-4",
              name: "send_message",
              arguments: { to: "bob", text: "hi" },
            },
          ],
          "toolUse",
        ),
      ),
      toolResult(3, "call-1", "a.txt", false),
      toolResult(4, "call-2", "command not found", true),
    ]);

    const [answer] = chatMessages(state);
    expect(answer).toMatchObject({
      role: "assistant",
      parts: [
        { type: "thinking", text: "Look first" },
        { type: "text", text: "Checking." },
        {
          type: "tool",
          name: "bash",
          input: { command: "ls" },
          status: "done",
          output: "a.txt",
        },
        {
          type: "tool",
          name: "bash",
          status: "failed",
          output: "command not found",
        },
        { type: "tool", name: "read", status: "running", output: undefined },
      ],
    });
  });
  it("leaves out a stored answer that is only the empty-answer placeholder", () => {
    const state = withEntries([
      assistantEntry(2, assistant(textBlock("(no content)"), "stop")),
      assistantEntry(3, assistant(textBlock(" (no content)\n"), "stop")),
      assistantEntry(
        4,
        assistant(
          [
            { type: "text", text: "(no content)" },
            {
              type: "toolCall",
              id: "call-1",
              name: "bash",
              arguments: { command: "ls" },
            },
          ],
          "toolUse",
        ),
      ),
      assistantEntry(5, assistant(textBlock("Done."), "stop")),
      assistantEntry(6, assistant(textBlock("Got (no content) back"), "stop")),
    ]);

    expect(
      chatMessages(state).map((message) =>
        message.role === "assistant"
          ? [message.text, message.parts.map((part) => part.type)]
          : [message.role],
      ),
    ).toEqual([
      ["", ["tool"]],
      ["Done.", ["text"]],
      ["Got (no content) back", ["text"]],
    ]);
  });

  it("leaves out a finished step without text or tool calls", () => {
    const state = withEntries([
      assistantEntry(2, assistant([], "stop")),
      assistantEntry(
        3,
        assistant(
          [
            { type: "thinking", thinking: "Nothing to say." },
            { type: "text", text: "\n " },
          ],
          "stop",
        ),
      ),
    ]);

    expect(chatMessages(state)).toEqual([]);
  });

  it("shows past calls to the removed people tools as ordinary tool calls", () => {
    const result = (id: number, toolCallId: string, toolName: string) =>
      ({
        id: id as EntryRecord["id"],
        conversationId: 1 as EntryRecord["conversationId"],
        kind: "pi.tool-result",
        model: [
          {
            role: "toolResult",
            toolCallId,
            toolName,
            content: [{ type: "text", text: "Posted." }],
            isError: false,
            timestamp: 0,
          },
        ],
      }) as EntryRecord;
    const state = withEntries([
      assistantEntry(
        2,
        assistant(
          [
            {
              type: "toolCall",
              id: "call-p",
              name: "message_people",
              arguments: { text: "Done with the build." },
            },
            {
              type: "toolCall",
              id: "call-q",
              name: "ask_people",
              arguments: { question: "Squash or rebase?" },
            },
          ],
          "toolUse",
        ),
      ),
      result(3, "call-p", "message_people"),
      result(4, "call-q", "ask_people"),
    ]);

    const messages = chatMessages(state);
    expect(messages.map((message) => message.role)).toEqual(["assistant"]);
    expect(messages[0]).toMatchObject({
      parts: [
        { type: "tool", name: "message_people", status: "done" },
        { type: "tool", name: "ask_people", status: "done" },
      ],
    });
  });

  it("shows a tool call without a result as stopped when the answer stopped", () => {
    const state = withEntries([
      assistantEntry(
        2,
        assistant(
          [
            { type: "text", text: "Before." },
            {
              type: "toolCall",
              id: "call-1",
              name: "bash",
              arguments: { command: "sleep 100" },
            },
            { type: "text", text: "After." },
          ],
          "aborted",
        ),
      ),
    ]);

    expect(chatMessages(state)).toMatchObject([
      {
        role: "assistant",
        text: "Before.\n\nAfter.",
        status: "stopped",
        parts: [
          { type: "text" },
          { type: "tool", status: "stopped" },
          { type: "text" },
        ],
      },
    ]);
  });
});
