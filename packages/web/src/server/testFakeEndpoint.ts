import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeEndpointRequest = {
  method: string;
  path: string;
  authorization: string | undefined;
};

export type FakeEndpoint = {
  baseUrl: string;
  requests: FakeEndpointRequest[];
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
  } = {},
): Promise<FakeEndpoint> {
  const requests: FakeEndpointRequest[] = [];
  const server: Server = createServer((request, response) => {
    const path = request.url ?? "";
    requests.push({
      method: request.method ?? "",
      path,
      authorization: request.headers.authorization,
    });
    request.resume();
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
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(chunk({ role: "assistant", content: "OK" }, null));
        response.write(chunk({}, "stop"));
        response.end("data: [DONE]\n\n");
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
    requests,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}
