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
  chatMessages(state).map((message) =>
    message.role === "user"
      ? { role: "user", text: message.text }
      : { role: "assistant", text: message.text, status: message.status },
  );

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
        thinking: "Let me think",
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
});
