import { randomUUID } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { Cradle } from "@/server/cradle";

export type FakeEndpointRequest = {
  method: string;
  path: string;
  authorization: string | undefined;
};

/** An HTTP error status that the fake endpoint answers with instead of text. */
export type FakeEndpointFailure = { status: number };

export type FakeToolCall = { name: string; arguments: object };

/**
 * A chat completion answer, from the request's JSON body: text, tool calls or
 * a failure. An async iterable streams each of its text parts as one chunk.
 */
export type FakeEndpointAnswer = (
  body: unknown,
) =>
  | string
  | { toolCalls: FakeToolCall[] }
  | Promise<string | { toolCalls: FakeToolCall[] } | FakeEndpointFailure>
  | AsyncIterable<string>;

export type FakeEndpoint = {
  baseUrl: string;
  requests: FakeEndpointRequest[];
  bodies: unknown[];
  close: () => Promise<void>;
};

const chunk = (delta: object, finishReason: string | null) =>
  `data: ${JSON.stringify({
    id: "chatcmpl-test",
    object: "chat.completion.chunk",
    created: 0,
    model: "test",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  })}\n\n`;

export async function startFakeEndpoint(
  options: {
    modelIds?: string[];
    redirectModels?: boolean;
    echoAuthorization?: boolean;
    answer?: FakeEndpointAnswer;
  } = {},
): Promise<FakeEndpoint> {
  const requests: FakeEndpointRequest[] = [];
  const bodies: unknown[] = [];
  const server: Server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push({
      method: request.method ?? "",
      path,
      authorization: request.headers.authorization,
    });
    const body: Buffer[] = [];
    request.on("data", (data: Buffer) => body.push(data));
    request.on("end", () => {
      if (options.echoAuthorization === true) {
        response.writeHead(401, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              message: `Rejected ${request.headers.authorization ?? ""}`,
            },
          }),
        );
        return;
      }
      if (path === "/v1/models" && options.redirectModels === true) {
        response.writeHead(302, { location: "/v1/other" }).end();
        return;
      }
      if (path === "/v1/models" || path === "/v1/other") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            object: "list",
            data: (options.modelIds ?? ["llama", "qwen"]).map((id) => ({
              id,
              object: "model",
            })),
          }),
        );
        return;
      }
      if (path === "/v1/chat/completions") {
        const text = Buffer.concat(body).toString("utf8");
        bodies.push(JSON.parse(text) as unknown);
        void answerChat(options.answer, text, response);
        return;
      }
      response.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    bodies,
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}

async function answerChat(
  answer: FakeEndpointAnswer | undefined,
  body: string,
  response: ServerResponse,
) {
  const answered =
    answer === undefined ? "OK" : answer(JSON.parse(body) as unknown);
  if (isAsyncIterable(answered)) {
    response.writeHead(200, { "content-type": "text/event-stream" });
    for await (const part of answered) {
      if (response.destroyed) return;
      response.write(chunk({ role: "assistant", content: part }, null));
    }
    if (response.destroyed) return;
    response.write(chunk({}, "stop"));
    response.end("data: [DONE]\n\n");
    return;
  }
  const result = await answered;
  if (response.destroyed) return;
  if (typeof result === "object" && "status" in result) {
    response.writeHead(result.status, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: { message: "Fake failure" } }));
    return;
  }
  response.writeHead(200, { "content-type": "text/event-stream" });
  if (typeof result === "string") {
    response.write(chunk({ role: "assistant", content: result }, null));
    response.write(chunk({}, "stop"));
  } else {
    response.write(
      chunk(
        {
          role: "assistant",
          tool_calls: result.toolCalls.map((call, index) => ({
            index,
            id: `call_${String(index)}_${randomUUID()}`,
            type: "function",
            function: {
              name: call.name,
              arguments: JSON.stringify(call.arguments),
            },
          })),
        },
        null,
      ),
    );
    response.write(chunk({}, "tool_calls"));
  }
  response.end("data: [DONE]\n\n");
}

export function chatMessages(
  body: unknown,
): { role: string; content: unknown }[] {
  return (
    (body as { messages?: { role: string; content: unknown }[] }).messages ?? []
  );
}

function contentText(content: unknown): string | undefined {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((part: { text?: string }) => part.text ?? "").join("");
  }
  return undefined;
}

export function lastUserText(body: unknown): string {
  const message = lastUserMessage(body);
  const fenced =
    /^\[message m\d+ from [^\n]*\]\n<<<(m\d+) (\w+)\n([\s\S]*?)\n\1 \2>>>/.exec(
      message,
    );
  return fenced?.[3] ?? message;
}

export function maskMessage(text: string): string {
  return text
    .replace(/^(<<<m\d+ )[a-z0-9]{6}$/gm, "$1TAG")
    .replace(/^(m\d+ )[a-z0-9]{6}>>>$/gm, "$1TAG>>>")
    .replace(/\bm\d+\b/g, "mN")
    .replace(
      /^(\[message [^\n]*), \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC\]$/gm,
      "$1]",
    );
}

export function lastUserMessage(body: unknown): string {
  const content = chatMessages(body).findLast(
    (message) => message.role === "user",
  )?.content;
  return contentText(content) ?? "";
}

export function lastToolResult(body: unknown): string | undefined {
  const content = chatMessages(body).findLast(
    (message) => message.role === "tool",
  )?.content;
  if (content === undefined) return undefined;
  return contentText(content) ?? JSON.stringify(content);
}

export function systemText(body: unknown): string {
  return chatMessages(body)
    .filter(
      (message) => message.role === "system" || message.role === "developer",
    )
    .map((message) =>
      typeof message.content === "string"
        ? message.content
        : Array.isArray(message.content)
          ? message.content
              .map((part: { text?: string }) => part.text ?? "")
              .join("")
          : "",
    )
    .join("\n");
}

export async function useEndpointAsPool(
  cradle: Pick<Cradle, "modelProviders" | "modelPools">,
  endpoint: FakeEndpoint,
  poolName?: string,
): Promise<string> {
  const name = `Fake ${randomUUID()}`;
  const saved = (
    await cradle.modelProviders.saveEndpoint({
      name,
      baseUrl: endpoint.baseUrl,
      models: [
        {
          id: "echo",
          name: "Echo",
          contextWindow: 32_768,
          maxTokens: 1024,
          images: false,
          reasoning: false,
        },
      ],
    })
  )._unsafeUnwrap();
  const connection = saved.connections.find((item) => item.name === name);
  if (connection === undefined) throw new Error("No connection was saved");
  const entries = [
    {
      target: { kind: "connection" as const, connectionId: connection.id },
      modelId: "echo",
      thinkingLevel: "off" as const,
    },
  ];
  const pools = cradle.modelPools;
  if (poolName === undefined) {
    const id = await pools.defaultPoolId();
    const current = (await pools.list()).pools.find((pool) => pool.id === id);
    (
      await pools.update(id, { name: current?.name ?? "Default", entries })
    )._unsafeUnwrap();
    return id;
  }
  const existing = await pools.findByName(poolName);
  if (existing !== undefined) {
    (
      await pools.update(existing.id, { name: poolName, entries })
    )._unsafeUnwrap();
    return existing.id;
  }
  const created = (
    await pools.create({ name: poolName, entries })
  )._unsafeUnwrap();
  const pool = created.pools.find((item) => item.name === poolName);
  if (pool === undefined) throw new Error("No pool was created");
  return pool.id;
}

function isAsyncIterable(value: unknown): value is AsyncIterable<string> {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}
