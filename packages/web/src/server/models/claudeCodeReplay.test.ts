import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import { rewriteInitialRequest } from "@/server/vendor/pi-claude-code/claude-cli";
import {
  prepareFrames,
  prepareNativeTranscript,
} from "@/server/vendor/pi-claude-code/transcript";

const user = (text: string): Message => ({
  role: "user",
  content: text,
  timestamp: 0,
});

const assistant = (
  content: AssistantMessage["content"],
  stopReason: AssistantMessage["stopReason"] = "stop",
): Message => ({
  role: "assistant",
  content,
  api: "claude-code-stream-json",
  provider: "claude-code",
  model: "claude-sonnet-5-5",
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
});

const withCarrier = (
  message: Message,
  content: unknown[],
  text = "",
): Message =>
  ({
    ...message,
    diagnostics: [
      {
        type: "claude-code.native-assistant.v1",
        timestamp: 0,
        details: {
          carrier: {
            version: 1,
            message: { role: "assistant", content },
            projection: { text, toolCalls: [] },
          },
        },
      },
    ],
  }) as never;

const shape = (messages: Message[]) =>
  prepareFrames(messages).map((frame) => [
    frame.type,
    frame.message.content.length,
  ]);

describe("Claude Code replay frames", () => {
  it("drops an empty answer and merges the user messages around it, as Claude Code does", () => {
    for (const empty of [
      assistant([{ type: "text", text: "(no content)" }]),
      assistant([{ type: "text", text: " (no content)\n" }]),
      withCarrier(
        assistant([{ type: "text", text: "(no content)" }]),
        [{ type: "text", text: "(no content)" }],
        "(no content)",
      ),
      withCarrier(assistant([{ type: "text", text: "" }]), [
        { type: "thinking", thinking: "hm", signature: "sig" },
        { type: "text", text: "" },
      ]),
      withCarrier(assistant([]), [
        { type: "thinking", thinking: "hm", signature: "" },
      ]),
    ]) {
      expect(
        shape([
          user("one"),
          assistant([{ type: "text", text: "ok" }]),
          user("two"),
          empty,
          user("three"),
        ]),
      ).toEqual([
        ["user", 1],
        ["assistant", 1],
        ["user", 2],
      ]);
    }
  });

  it("keeps answers that Claude Code keeps", () => {
    for (const kept of [
      assistant([
        { type: "text", text: "hi" },
        { type: "text", text: "(no content)" },
      ]),
      withCarrier(assistant([]), [
        { type: "thinking", thinking: "hm", signature: "sig" },
      ]),
    ]) {
      expect(
        shape([user("one"), kept, user("two")]).map(([type]) => type),
      ).toEqual(["user", "assistant", "user"]);
    }
  });

  it("keeps a tool call that follows the placeholder text", () => {
    const frames = prepareFrames([
      user("one"),
      assistant(
        [
          { type: "text", text: "(no content)" },
          { type: "toolCall", id: "t1", name: "bash", arguments: {} },
        ],
        "toolUse",
      ),
      {
        role: "toolResult",
        toolCallId: "t1",
        toolName: "bash",
        content: [],
        isError: false,
        timestamp: 0,
      },
      user("two"),
    ]);

    expect(frames.map((frame) => frame.type)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
  });

  it("drops several quiet final steps after tool rounds", () => {
    const messages: Message[] = [];
    for (let round = 0; round < 3; round++) {
      const id = `t${String(round)}`;
      messages.push(
        user(`message ${String(round)}`),
        assistant(
          [{ type: "toolCall", id, name: "send_message", arguments: {} }],
          "toolUse",
        ),
        {
          role: "toolResult",
          toolCallId: id,
          toolName: "send_message",
          content: [{ type: "text", text: "Sent." }],
          isError: false,
          timestamp: 0,
        },
        withCarrier(assistant([]), [{ type: "text", text: "(no content)" }]),
      );
    }
    messages.push(user("now"));

    const frames = prepareFrames(messages);

    expect(frames.map((frame) => frame.type)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ]);
    expect(frames.at(-1)?.message.content).toHaveLength(2);
  });

  it("keeps quiet thinking-only steps and drops empty ones in one history", () => {
    const frames = prepareFrames([
      user("one"),
      withCarrier(assistant([]), [
        {
          type: "thinking",
          thinking: "nobody needs a reply",
          signature: "sig",
        },
      ]),
      user("two"),
      withCarrier(assistant([]), [{ type: "text", text: "(no content)" }]),
      user("three"),
      withCarrier(assistant([]), [
        { type: "thinking", thinking: "still quiet", signature: "sig" },
      ]),
      user("four"),
      assistant([{ type: "text", text: "(no content)" }]),
      user("five"),
    ]);

    expect(
      frames.map((frame) => [frame.type, frame.message.content.length]),
    ).toEqual([
      ["user", 1],
      ["assistant", 1],
      ["user", 2],
      ["assistant", 1],
      ["user", 2],
    ]);
  });

  it("replays a long history with one empty answer as one user message fewer", () => {
    const messages: Message[] = [];
    for (let index = 0; index < 250; index++) {
      messages.push(user(`message ${String(index)}`));
      if (index < 249) {
        messages.push(
          assistant([
            {
              type: "text",
              text: index === 120 ? "(no content)" : `answer ${String(index)}`,
            },
          ]),
        );
      }
    }

    const frames = prepareFrames(messages);

    expect(frames.filter((frame) => frame.type === "user")).toHaveLength(249);
    expect(frames.filter((frame) => frame.type === "assistant")).toHaveLength(
      248,
    );
  });

  it("passes the user message check when Claude Code merged the users around an empty answer", () => {
    const frames = prepareFrames([
      user("one"),
      assistant([{ type: "text", text: "ok" }]),
      user("two"),
      assistant([{ type: "text", text: "(no content)" }]),
      user("three"),
    ]);
    const wire = {
      messages: [
        { role: "user", content: [{ type: "text", text: "one" }] },
        { role: "assistant", content: [{ type: "text", text: "ok" }] },
        {
          role: "user",
          content: [
            { type: "text", text: "two\n" },
            { type: "text", text: "three" },
          ],
        },
      ],
    };

    const rewritten = JSON.parse(
      rewriteInitialRequest(
        Buffer.from(JSON.stringify(wire)),
        frames,
        undefined,
      ).toString("utf8"),
    ) as typeof wire;

    expect(rewritten.messages.at(-1)?.content).toEqual([
      { type: "text", text: "two" },
      { type: "text", text: "three" },
    ]);
  });

  it("replays a desk where quiet replies left empty answers, as the quiet-reply prompt produces them", () => {
    const quiet = withCarrier(
      assistant([
        {
          type: "thinking",
          thinking: "Nobody needs a reply.",
          thinkingSignature: "sig",
        },
        { type: "text", text: "(no content)" },
      ]),
      [
        {
          type: "thinking",
          thinking: "Nobody needs a reply.",
          signature: "sig",
        },
        { type: "text", text: "(no content)" },
      ],
      "(no content)",
    );
    const frames = prepareFrames([
      user("[message m1 from Lead (#9a058e), 2026-12-10 12:00 UTC] status?"),
      assistant([{ type: "text", text: "Working on it." }]),
      user(
        "[message m2 from trigger ci-watch, 2026-12-10 12:05 UTC] CI passed",
      ),
      quiet,
      user(
        "[message m3 from Lead (#9a058e), 2026-12-10 12:10 UTC] FYI, merged",
      ),
      quiet,
      user("[message m4 from Ann, 2026-12-10 12:15 UTC] done?"),
    ]);
    const wire = {
      messages: [
        { role: "user", content: [{ type: "text", text: "m1" }] },
        {
          role: "assistant",
          content: [{ type: "text", text: "Working on it." }],
        },
        {
          role: "user",
          content: [
            { type: "text", text: "m2" },
            { type: "text", text: "m3" },
            { type: "text", text: "m4" },
          ],
        },
      ],
    };

    expect(frames.map((frame) => frame.type)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    const rewritten = JSON.parse(
      rewriteInitialRequest(
        Buffer.from(JSON.stringify(wire)),
        frames,
        undefined,
      ).toString("utf8"),
    ) as typeof wire;
    expect(rewritten.messages.at(-1)?.content).toHaveLength(3);
  });

  it("counts only replayed answers when it places tool changes", () => {
    const tool = (name: string) => ({
      name,
      description: name,
      parameters: { type: "object", properties: {} },
    });
    const plan = prepareNativeTranscript(
      [
        {
          role: "system",
          content: "prompt",
          toolsAdded: [tool("a")],
          timestamp: 0,
        },
        user("one"),
        assistant([{ type: "text", text: "ok" }]),
        user("two"),
        assistant([{ type: "text", text: "(no content)" }]),
        { role: "system", content: "", toolsAdded: [tool("b")], timestamp: 0 },
        user("three"),
        assistant([{ type: "text", text: "done" }]),
        user("four"),
      ] as Message[],
      true,
    );

    expect(plan?.systemInjections.map((item) => item.beforeAssistant)).toEqual([
      1,
    ]);
  });
});
