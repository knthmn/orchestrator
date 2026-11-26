import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { EntryRecord, JsonObject } from "@earendil-works/pi-durable";
import { describe, expect, it } from "vite-plus/test";

import type { DeskEvent } from "@/definitions/desk.defn";

import {
  applyBatch,
  type ChatState,
  chatMessages,
  initialChatState,
} from "./chatState";
import queueTurnJson from "./fixtures/queueTurn.json";
import stopTurnJson from "./fixtures/stopTurn.json";

/** Recorded with DeskService: "one" is held, "two" waits, then both are answered. */
const queueTurn = queueTurnJson as unknown as DeskEvent[][];
/** Recorded with DeskService: "one" is held, "two" waits, Stop, then "three". */
const stopTurn = stopTurnJson as unknown as DeskEvent[][];

const replay = (batches: DeskEvent[][], state = initialChatState) =>
  batches.reduce(applyBatch, state);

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

/** A snapshot of `state`, as the server sends it to a client that connects. */
function snapshotOf(state: ChatState): DeskEvent {
  return {
    type: "snapshot",
    entries: state.entries,
    ...(state.running ? { run: { inputs: [] } } : {}),
    ...(state.live === undefined
      ? {}
      : { generation: { attempt: 0, message: state.live } }),
    tools: [],
    nestedTools: [],
    compactions: [],
    inbox: [],
    agent: {},
    usage: { models: {}, tools: {} },
  };
}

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

const loaded = replay([[snapshotOf(initialChatState)]]);

describe("chat state", () => {
  it("shows a full turn with a queued message", () => {
    const state = replay(queueTurn);

    expect(summary(state)).toEqual([
      { role: "user", text: "one" },
      { role: "assistant", text: "Partial Echo: one", status: "done" },
      { role: "user", text: "two" },
      { role: "assistant", text: "Echo: two", status: "done" },
    ]);
    expect(state.running).toBe(false);
    expect(state.queue).toEqual([]);
    expect(chatMessages(state)[0]).toMatchObject({
      from: { type: "user", userId: "user-1", name: "Ann" },
      sentAt: expect.any(String) as string,
    });
  });

  it("gives the same result from a snapshot taken at any point", () => {
    const full = summary(replay(queueTurn));

    for (let at = 1; at < queueTurn.length; at++) {
      const before = replay(queueTurn.slice(0, at));
      const fromSnapshot = replay(queueTurn.slice(at), {
        ...applyBatch(initialChatState, [snapshotOf(before)]),
        queue: before.queue,
      });
      expect(summary(fromSnapshot)).toEqual(full);
    }
  });

  it("adds and removes queued messages", () => {
    const waiting = replay(queueTurn.slice(0, 3));
    expect(waiting.queue.map((item) => item.text)).toEqual(["two"]);
    expect(waiting.running).toBe(true);

    expect(replay(queueTurn.slice(0, 4)).queue).toEqual([]);
  });

  it("marks a stopped answer and keeps its text", () => {
    const state = replay(stopTurn);

    expect(summary(state)).toEqual([
      { role: "user", text: "one" },
      { role: "assistant", text: "Partial ", status: "stopped" },
      { role: "user", text: "three" },
      { role: "assistant", text: "Echo: three", status: "done" },
    ]);
    expect(state.failures).toEqual([]);
  });

  it("marks an answer that a restart cut off", () => {
    const state = applyBatch(initialChatState, [
      snapshotOf({
        ...initialChatState,
        running: true,
        entries: [assistantEntry(5, assistant(textBlock("Part"), "aborted"))],
        live: assistant(textBlock("Again"), "pending"),
      }),
    ]);

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Part", status: "interrupted" },
      { role: "assistant", text: "Again", status: "writing" },
    ]);
  });

  it("marks a cut-off part also once the new answer is done", () => {
    const state = applyBatch(initialChatState, [
      snapshotOf({
        ...initialChatState,
        entries: [
          assistantEntry(5, assistant(textBlock("Part"), "aborted")),
          assistantEntry(6, assistant(textBlock("Again"), "stop")),
        ],
      }),
    ]);

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Part", status: "interrupted" },
      { role: "assistant", text: "Again", status: "done" },
    ]);
  });

  it("marks the last answer as cut off while its run goes on", () => {
    const state = applyBatch(initialChatState, [
      snapshotOf({
        ...initialChatState,
        running: true,
        entries: [
          assistantEntry(5, assistant(textBlock("Part"), "aborted")),
          assistantEntry(6, assistant([], "error", "Overloaded")),
        ],
      }),
    ]);

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Part", status: "interrupted" },
    ]);
  });

  it("hides a failed attempt that the model retried", () => {
    const state = applyBatch(initialChatState, [
      snapshotOf({
        ...initialChatState,
        entries: [
          assistantEntry(5, assistant([], "error", "Overloaded")),
          assistantEntry(6, assistant(textBlock("Answer"), "stop")),
        ],
      }),
    ]);

    expect(summary(state)).toEqual([
      { role: "assistant", text: "Answer", status: "done" },
    ]);
  });

  it("builds the answer being written from its deltas", () => {
    const state = applyBatch(loaded, [
      { type: "run_start", inputs: [] },
      { type: "message_start", message: assistant([], "pending") },
      {
        type: "message_update",
        usage: assistant([], "pending").usage,
        changes: [
          {
            type: "thinking_start",
            contentIndex: 0,
            block: { type: "thinking", thinking: "Let me" },
          },
          { type: "thinking_delta", contentIndex: 0, delta: " think" },
          {
            type: "text_start",
            contentIndex: 1,
            block: { type: "text", text: "Hel" },
          },
        ],
      },
      {
        type: "message_update",
        usage: assistant([], "pending").usage,
        changes: [{ type: "text_delta", contentIndex: 1, delta: "lo" }],
      },
    ]);

    expect(chatMessages(state)).toEqual([
      {
        role: "assistant",
        key: "live",
        text: "Hello",
        parts: [
          { type: "thinking", text: "Let me think" },
          { type: "text", text: "Hello" },
        ],
        status: "writing",
      },
    ]);
    expect(state.running).toBe(true);
  });

  it("shows the error of a failed answer", () => {
    const failed = assistant([], "error", "Rate limited");
    const state = applyBatch(loaded, [
      { type: "message_start", message: assistant([], "pending") },
      { type: "message_end", entry: assistantEntry(5, failed) },
    ]);

    expect(chatMessages(state)).toMatchObject([
      { role: "assistant", status: "error" },
    ]);
  });

  it("keeps inputs that ended without an answer", () => {
    const state = applyBatch(loaded, [
      {
        type: "submission",
        record: {
          id: 3 as never,
          conversationId: 1 as never,
          type: "input",
          status: "unanswered",
          reason: "no_model",
        },
      },
    ]);

    expect(state.failures).toMatchObject([{ id: 3, reason: "no_model" }]);
    expect(state.seenSubmissions).toEqual([3]);
  });

  it("shows a retry until the next attempt starts", () => {
    const retrying = applyBatch(loaded, [
      { type: "auto_retry_start", attempt: 1, at: 1000, errorMessage: "503" },
    ]);
    expect(retrying.retry).toEqual({ attempt: 1 });

    const writing = applyBatch(retrying, [
      { type: "message_start", message: assistant([], "pending") },
    ]);
    expect(writing.retry).toBeUndefined();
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
    const state = applyBatch(initialChatState, [
      snapshotOf({
        ...initialChatState,
        entries: [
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
        ],
      }),
    ]);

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
      slug: "bob",
      name: "Bob",
    };
    const state = applyBatch(loaded, [
      {
        type: "message_end",
        entry: deskMessage(1, "[message from Ann]\n\nask bob", {
          from: { type: "user", userId: "user-1", name: "Ann" },
          sentAt: "2026-11-01T00:00:00.000Z",
          prefix: "[message from Ann]",
        }),
      },
      {
        type: "message_end",
        entry: assistantEntry(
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
      },
      {
        type: "message_end",
        entry: {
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
      },
      {
        type: "message_end",
        entry: assistantEntry(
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
      },
      {
        type: "message_end",
        entry: {
          id: 6 as EntryRecord["id"],
          conversationId: 1 as EntryRecord["conversationId"],
          kind: "pi.tool-result",
          model: [
            {
              role: "toolResult",
              toolCallId: "call-1",
              toolName: "send_message",
              content: [{ type: "text", text: "Sent to Bob (@bob)." }],
              isError: false,
              timestamp: 0,
            },
          ],
        },
      },
      {
        type: "message_end",
        entry: deskMessage(4, "[message from Bob (@bob)]\n\nlooks good", {
          from: bob,
          sentAt: "2026-11-01T00:00:00.000Z",
          prefix: "[message from Bob (@bob)]",
        }),
      },
    ]);

    expect(summary(state)).toEqual([
      { role: "user", text: "ask bob" },
      { role: "assistant", text: "", status: "done" },
      { role: "sent", to: "bob", text: "please review" },
      { role: "sent", to: "nobody", text: "hi" },
      { role: "assistant", text: "", status: "stopped" },
      { role: "agent", text: "looks good" },
    ]);
    expect(chatMessages(state)).toMatchObject([
      {},
      {},
      { status: "sent", error: undefined },
      { status: "failed", error: "No agent has that slug." },
      {},
      { from: bob },
    ]);
  });
  it("shows messages to people on their own, also between tool calls of one run", () => {
    const toolResult = (
      id: number,
      callId: string,
      isError = false,
    ): EntryRecord => ({
      id: id as EntryRecord["id"],
      conversationId: 1 as EntryRecord["conversationId"],
      kind: "pi.tool-result",
      model: [
        {
          role: "toolResult",
          toolCallId: callId,
          toolName: "message_people",
          content: [
            { type: "text", text: isError ? "m9: no such message" : "Posted." },
          ],
          ...(isError
            ? {}
            : {
                details: {
                  quotes: [
                    {
                      id: "m3",
                      from: { type: "user", userId: "u1", name: "Ann" },
                      sentAt: "2026-11-20T09:15:00.000Z",
                      text: "Is it done?",
                    },
                  ],
                },
              }),
          isError,
          timestamp: Date.parse("2026-11-20T09:42:00.000Z"),
        },
      ],
    });
    const state = applyBatch(loaded, [
      {
        type: "message_end",
        entry: assistantEntry(
          1,
          assistant(
            [
              {
                type: "toolCall",
                id: "c1",
                name: "bash",
                arguments: { command: "ls" },
              },
              {
                type: "toolCall",
                id: "c2",
                name: "message_people",
                arguments: { text: " Halfway there. ", quote: ["m3"] },
              },
            ],
            "toolUse",
          ),
        ),
      },
      { type: "message_end", entry: toolResult(2, "c2") },
      {
        type: "message_end",
        entry: assistantEntry(
          3,
          assistant(
            [
              {
                type: "toolCall",
                id: "c3",
                name: "message_people",
                arguments: { text: "see m9", quote: ["m9"] },
              },
            ],
            "toolUse",
          ),
        ),
      },
      { type: "message_end", entry: toolResult(4, "c3", true) },
      {
        type: "message_end",
        entry: assistantEntry(5, assistant(textBlock("Done."), "stop")),
      },
    ]);

    const messages = chatMessages(state);
    expect(messages.map((message) => message.role)).toEqual([
      "assistant",
      "people",
      "assistant",
      "people",
      "assistant",
    ]);
    expect(messages[0]).toMatchObject({
      parts: [{ type: "tool", name: "bash" }],
    });
    expect(messages[1]).toMatchObject({
      text: "Halfway there.",
      sentAt: "2026-11-20T09:42:00.000Z",
      quotes: [{ id: "m3", text: "Is it done?" }],
      status: "sent",
    });
    expect(messages[3]).toMatchObject({
      status: "failed",
      error: "m9: no such message",
    });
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
    const state = applyBatch(loaded, [
      {
        type: "message_end",
        entry: assistantEntry(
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
      },
      { type: "message_end", entry: toolResult(3, "call-1", "a.txt", false) },
      {
        type: "message_end",
        entry: toolResult(4, "call-2", "command not found", true),
      },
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
  it("shows a tool call without a result as stopped when the answer stopped", () => {
    const state = applyBatch(loaded, [
      {
        type: "message_end",
        entry: assistantEntry(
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
      },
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
