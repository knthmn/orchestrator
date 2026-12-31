import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  AssistantMessage,
  Message,
  TranscriptContext,
} from "@earendil-works/pi-ai";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  closeClaudeProcesses,
  type RunClaudeInput,
} from "@/server/vendor/pi-claude-code/claude-cli";
import { claudeCodeProvider } from "@/server/vendor/pi-claude-code/factory";

type Block = Record<string, unknown> & { type: string; text?: string };
type WireMessage = { role: string; content: string | Block[] };
type WireRequest = {
  system: Block[];
  tools: Block[];
  messages: WireMessage[];
};

const upstream = vi.hoisted(() => ({ url: "" }));

vi.mock("@/server/vendor/pi-claude-code/claude-cli", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("@/server/vendor/pi-claude-code/claude-cli")
    >();
  return {
    ...original,
    runClaudeRequest: (input: RunClaudeInput) =>
      original.runClaudeRequest({ ...input, upstreamUrl: upstream.url }),
  };
});

vi.setConfig({ testTimeout: 60_000 });

const MODEL = "claude-opus-5";
const UNREACHABLE_PROXY = "http://127.0.0.1:9";
const COMMAND = join(import.meta.dirname, "../../../node_modules/.bin/claude");
const QUIET = {
  type: "thinking",
  thinking: "nobody needs a reply",
  signature: "c3ludGhldGlj",
};
const REDACTED = { type: "redacted_thinking", data: "c3ludGhldGlj" };

const text = (value: string): Block => ({ type: "text", text: value });

const user = (content: string): Message => ({
  role: "user",
  content,
  timestamp: 0,
});

function blockEvents(block: Block, index: number) {
  const start = (content_block: Block) => ({
    type: "content_block_start",
    index,
    content_block,
  });
  const delta = (value: Block) => ({
    type: "content_block_delta",
    index,
    delta: value,
  });
  switch (block.type) {
    case "text":
      return [
        start({ ...block, text: "" }),
        delta({ type: "text_delta", text: block.text ?? "" }),
      ];
    case "thinking":
      return [
        start({ type: "thinking", thinking: "", signature: "" }),
        delta({ type: "thinking_delta", thinking: block["thinking"] }),
        delta({ type: "signature_delta", signature: block["signature"] }),
      ];
    case "tool_use":
      return [
        start({ ...block, input: {} }),
        delta({
          type: "input_json_delta",
          partial_json: JSON.stringify(block["input"]),
        }),
      ];
    default:
      return [start(block)];
  }
}

async function startModel() {
  const requests: WireRequest[] = [];
  const replies: Block[][] = [];
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      requests.push(
        JSON.parse(Buffer.concat(chunks).toString("utf8")) as WireRequest,
      );
      const content = replies.shift() ?? [text("OK")];
      const usage = { input_tokens: 1, output_tokens: 1 };
      const events = [
        {
          type: "message_start",
          message: {
            id: `msg_${randomUUID()}`,
            type: "message",
            role: "assistant",
            model: MODEL,
            content: [],
            stop_reason: null,
            usage,
          },
        },
        ...content.flatMap((block, index) => [
          ...blockEvents(block, index),
          { type: "content_block_stop", index },
        ]),
        {
          type: "message_delta",
          delta: {
            stop_reason: content.some((block) => block.type === "tool_use")
              ? "tool_use"
              : "end_turn",
          },
          usage,
        },
        { type: "message_stop" },
      ];
      response.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of events) {
        response.write(
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
        );
      }
      response.end();
    })();
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    requests,
    replies,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
        server.closeAllConnections();
      }),
  };
}

let root: string;
let model: Awaited<ReturnType<typeof startModel>>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "claude-code-cli-"));
  model = await startModel();
  upstream.url = model.url;
});

afterEach(async () => {
  await closeClaudeProcesses();
  await model.close();
  await rm(root, { recursive: true, force: true });
});

function conversation() {
  const provider = claudeCodeProvider({
    id: "synthetic",
    name: "Synthetic",
    command: COMMAND,
    configDir: join(root, "config"),
    baseEnv: {
      PATH: process.env["PATH"],
      HOME: root,
      HTTPS_PROXY: UNREACHABLE_PROXY,
      NO_PROXY: "127.0.0.1",
    },
  });
  const selected = provider.getModels().find(({ id }) => id === MODEL);
  if (!selected) throw new Error(`Missing model ${MODEL}`);
  const sessionId = randomUUID();
  const messages: Message[] = [
    {
      role: "system",
      content: "Synthetic system prompt.",
      toolsAdded: [
        {
          name: "lookup",
          description: "Look up a value.",
          parameters: { type: "object", properties: {} },
        },
      ],
      timestamp: 0,
    },
  ];
  return {
    messages,
    restart: () => closeClaudeProcesses(sessionId),
    ask: async (...added: Message[]): Promise<AssistantMessage> => {
      messages.push(...added);
      const answer = await provider
        .streamSimple(selected, { messages } as TranscriptContext, {
          apiKey: "synthetic",
          sessionId,
        })
        .result();
      messages.push(answer);
      return answer;
    },
  };
}

function lastRequest(): WireRequest {
  const request = model.requests.at(-1);
  if (!request) throw new Error("The model received no request");
  return request;
}

function turns({ messages }: WireRequest) {
  return messages
    .filter(({ role }) => role !== "system")
    .map(({ role, content }) => [
      role,
      ...(typeof content === "string" ? [content] : content).map((block) =>
        typeof block === "string" ? block : (block.text ?? block.type),
      ),
    ]);
}

function cacheMarkers({ system, tools, messages }: WireRequest): number {
  return [
    ...system,
    ...tools,
    ...messages.flatMap(({ content }) =>
      typeof content === "string" ? [] : content,
    ),
  ].filter((block) => block["cache_control"]).length;
}

it.each([
  ["signed", QUIET],
  ["redacted", REDACTED],
])(
  "answers in a new process after a %s thinking-only reply",
  async (_kind, quiet) => {
    const chat = conversation();
    model.replies.push([quiet]);
    const first = await chat.ask(user("one"));
    expect(first.content.map(({ type }) => type)).toEqual(["thinking"]);

    const second = await chat.ask(user("two"));
    expect(second.errorMessage).toBeUndefined();
    expect(second.content).toMatchObject([{ type: "text", text: "OK" }]);
    expect(turns(lastRequest())).toEqual([["user", "one", "two"]]);

    const third = await chat.ask(user("three"));
    expect(third.errorMessage).toBeUndefined();
    expect(turns(lastRequest())).toEqual([
      ["user", "one", "two"],
      ["assistant", "OK"],
      ["user", "three"],
    ]);
  },
);

it("continues a blocked conversation with every message and at most four cache markers", async () => {
  const chat = conversation();
  model.replies.push(
    [text("Hello")],
    [{ type: "tool_use", id: "toolu_1", name: "mcp__pi__lookup", input: {} }],
    [QUIET],
  );
  await chat.ask(user("one"));
  await chat.ask(user("two"));
  const quiet = await chat.ask({
    role: "toolResult",
    toolCallId: "toolu_1",
    toolName: "lookup",
    content: [{ type: "text", text: "42" }],
    isError: false,
    timestamp: 0,
  });
  expect(quiet.errorMessage).toBeUndefined();
  expect(quiet.content.map(({ type }) => type)).toEqual(["thinking"]);
  const failed: AssistantMessage = {
    ...quiet,
    content: [],
    diagnostics: [],
    stopReason: "error",
    errorMessage:
      "Claude Code request has 2 user messages where the history has 3",
  };
  chat.messages.push(user("three"), failed, user("four"), failed);
  await chat.restart();

  const answer = await chat.ask(
    { role: "system", content: "Updated prompt.", timestamp: 0 },
    user("five"),
  );

  expect(answer.errorMessage).toBeUndefined();
  expect(answer.content).toMatchObject([{ type: "text", text: "OK" }]);
  expect(turns(lastRequest())).toEqual([
    ["user", "one"],
    ["assistant", "Hello"],
    ["user", "two"],
    ["assistant", "tool_use"],
    ["user", "tool_result", "three", "four", "five"],
  ]);
  expect(JSON.stringify(lastRequest().messages)).toContain("Updated prompt.");
  expect(JSON.stringify(lastRequest().messages)).toContain('"content":"42"');
  const markers = model.requests.map(cacheMarkers);
  expect(Math.min(...markers)).toBeGreaterThan(0);
  expect(Math.max(...markers)).toBeLessThanOrEqual(4);
});
