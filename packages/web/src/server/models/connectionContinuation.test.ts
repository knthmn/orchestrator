import {
  normalizeContext,
  type Context,
  type Provider,
} from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { cleanupSessionResources } from "@earendil-works/pi-ai/session-resources";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { builtinConnectionProvider } from "@/server/models/builtinConnectionProvider";

const A = "conn-aaaaaaaaaaaa";
const B = "conn-bbbbbbbbbbbb";
const SESSION = "synthetic-owner-session";

function provider(id: typeof A | typeof B) {
  return builtinConnectionProvider(
    { id, kind: "anthropic-api", name: id },
    anthropicProvider(),
  );
}

function model(provider: Provider) {
  const found = provider
    .getModels()
    .find((model) => model.id === "claude-haiku-4-5");
  if (found === undefined) throw new Error("No test model");
  return found;
}

type RequestBody = {
  messages: unknown[];
  model: string;
  thread?: { type: string; previous_message_id?: string };
};

function capture() {
  const requests: { body: RequestBody; account: string | null }[] = [];
  let rejection: "thread_not_found" | "permission_error" | undefined;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const body = JSON.parse(await request.text()) as RequestBody;
    requests.push({ body, account: request.headers.get("x-api-key") });
    if (body.thread?.type === "continue" && rejection !== undefined) {
      return Response.json(
        {
          type: "error",
          error: {
            type:
              rejection === "thread_not_found"
                ? "invalid_request_error"
                : "permission_error",
            message: "Synthetic rejection",
            details: { error_code: rejection },
          },
        },
        { status: rejection === "thread_not_found" ? 400 : 403 },
      );
    }
    const message = {
      id: `msg_synthetic_${requests.length}`,
      type: "message",
      role: "assistant",
      model: body.model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
    const events = [
      { type: "message_start", message },
      {
        type: "content_block_start",
        index: 0,
        content_block: { type: "text", text: "" },
      },
      {
        type: "content_block_delta",
        index: 0,
        delta: { type: "text_delta", text: "Synthetic reply" },
      },
      { type: "content_block_stop", index: 0 },
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn", stop_sequence: null },
        usage: { output_tokens: 1 },
      },
      { type: "message_stop" },
    ];
    return new Response(
      events
        .map(
          (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
        )
        .join(""),
      {
        headers: { "content-type": "text/event-stream" },
      },
    );
  };
  return {
    requests,
    fetch,
    reject: (value: typeof rejection) => {
      rejection = value;
    },
  };
}

const initial: Context = {
  messages: [
    { role: "user", content: "Synthetic first request", timestamp: 0 },
  ],
};
const nextUser = {
  role: "user" as const,
  content: "Synthetic next request",
  timestamp: 1,
};

afterEach(() => {
  cleanupSessionResources();
});

describe("native Anthropic connection continuation", () => {
  it.each(["stream", "streamSimple"] as const)(
    "%s never continues another connection's thread",
    async (method) => {
      const a = provider(A);
      const b = provider(B);
      const captured = capture();
      const options = {
        sessionId: SESSION,
        apiKey: "mock-account-a",
        fetch: captured.fetch,
        maxRetries: 0,
      };
      const first = await a[method](
        model(a),
        normalizeContext(initial),
        options,
      ).result();
      const second = await b[method](
        model(b),
        normalizeContext({ messages: [...initial.messages, first, nextUser] }),
        { ...options, apiKey: "mock-account-b" },
      ).result();
      expect(first.stopReason).toBe("stop");
      expect(second.stopReason).toBe("stop");
      expect(captured.requests.map(({ body }) => body.thread)).toEqual([
        { type: "create" },
        { type: "create" },
      ]);
      expect(captured.requests[1]?.body.messages).toHaveLength(3);
    },
  );

  it("reuses a same-account thread across provider reload but not credential rotation", async () => {
    const captured = capture();
    let a = provider(A);
    const options = {
      sessionId: SESSION,
      apiKey: "mock-original",
      fetch: captured.fetch,
      maxRetries: 0,
    };
    const first = await a
      .streamSimple(model(a), normalizeContext(initial), options)
      .result();
    a = provider(A);
    const messages = [...initial.messages, first, nextUser];
    const second = await a
      .streamSimple(model(a), normalizeContext({ messages }), options)
      .result();
    expect(second.stopReason).toBe("stop");
    expect(captured.requests[1]?.body.thread).toEqual({
      type: "continue",
      previous_message_id: "msg_synthetic_1",
    });
    expect(captured.requests[1]?.body.messages).toHaveLength(1);
    const rotated = await a
      .streamSimple(
        model(a),
        normalizeContext({ messages: [...messages, second, nextUser] }),
        { ...options, apiKey: "mock-rotated" },
      )
      .result();
    expect(rotated.stopReason).toBe("stop");
    expect(captured.requests[2]?.body.thread).toEqual({ type: "create" });
    expect(captured.requests[2]?.body.messages).toHaveLength(5);
  });

  it("replays full history when the same account's server thread expires", async () => {
    const a = provider(A);
    const captured = capture();
    const options = {
      sessionId: SESSION,
      apiKey: "mock-a",
      fetch: captured.fetch,
      maxRetries: 0,
    };
    const first = await a
      .streamSimple(model(a), normalizeContext(initial), options)
      .result();
    captured.reject("thread_not_found");
    const second = await a
      .streamSimple(
        model(a),
        normalizeContext({ messages: [...initial.messages, first, nextUser] }),
        options,
      )
      .result();
    expect(second.stopReason).toBe("stop");
    expect(
      captured.requests.map(({ body }) => [
        body.thread?.type,
        body.messages.length,
      ]),
    ).toEqual([
      ["create", 1],
      ["continue", 1],
      ["create", 3],
    ]);
  });

  it("cleans scoped thread state when the original owner session closes", async () => {
    const a = provider(A);
    const captured = capture();
    const options = {
      sessionId: SESSION,
      apiKey: "mock-a",
      fetch: captured.fetch,
      maxRetries: 0,
    };
    const first = await a
      .streamSimple(model(a), normalizeContext(initial), options)
      .result();
    cleanupSessionResources(SESSION);
    const second = await a
      .streamSimple(
        model(a),
        normalizeContext({ messages: [...initial.messages, first, nextUser] }),
        options,
      )
      .result();
    expect(second.stopReason).toBe("stop");
    expect(captured.requests[1]?.body.thread).toEqual({ type: "create" });
    expect(captured.requests[1]?.body.messages).toHaveLength(3);
  });
});
