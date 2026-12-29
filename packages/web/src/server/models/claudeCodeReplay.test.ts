import {
  fauxToolCall,
  type AssistantMessage,
  type Message,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import { rewriteInitialRequest } from "@/server/vendor/pi-claude-code/claude-cli";
import { CLAUDE_CODE_MODELS } from "@/server/vendor/pi-claude-code/model-catalog";
import {
  prepareFrames,
  prepareMessages,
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

  it("restores the next request after consecutive quiet final steps", () => {
    const placeholder = { type: "text", text: "(no content)" } as const;
    const quiet = withCarrier(
      assistant([
        { type: "thinking", thinking: "done", thinkingSignature: "sig" },
        placeholder,
      ]),
      [{ type: "thinking", thinking: "done", signature: "sig" }, placeholder],
      placeholder.text,
    );
    const texts = [
      "trigger notification",
      "agent update",
      "person's question",
    ] as const;
    const frames = prepareFrames([
      user(texts[0]),
      quiet,
      user(texts[1]),
      quiet,
      user(texts[2]),
    ]);
    const content = texts.map((text) => ({ type: "text", text }));
    const wire = { messages: [{ role: "user", content }] };
    const result = JSON.parse(
      rewriteInitialRequest(
        Buffer.from(JSON.stringify(wire)),
        frames,
        undefined,
      ).toString("utf8"),
    ) as typeof wire;

    expect(frames.map((frame) => frame.type)).toEqual(["user"]);
    expect(result.messages).toEqual(wire.messages);
  });

  it("drops interrupted tools and pairs foreign calls before replay", () => {
    const model = CLAUDE_CODE_MODELS.find((entry) => entry.id === "default");
    if (!model) throw new Error("Missing default model");
    const call = (id: string) => fauxToolCall("inspect", {}, { id });
    const result = (id: string): Message => ({
      role: "toolResult",
      toolName: "inspect",
      toolCallId: id,
      content: [{ type: "text", text: "done" }],
      isError: false,
      timestamp: 0,
    });
    const prepared = prepareMessages(
      [
        user("Start"),
        assistant([call("discard")], "aborted"),
        result("discard"),
        assistant([{ type: "text", text: "partial" }], "error"),
        assistant([call("a:b"), call("a_b")], "toolUse"),
        result("a_b"),
      ],
      model,
    );
    const frames = prepareFrames(prepared);
    expect(frames.map((frame) => frame.type)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(frames[1]?.message.content).toMatchObject([
      { id: "a_b_1" },
      { id: "a_b" },
    ]);
    expect(frames[2]?.message.content).toMatchObject([
      { tool_use_id: "a_b", content: "done", is_error: false },
      { tool_use_id: "a_b_1", content: "No result provided", is_error: true },
    ]);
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
