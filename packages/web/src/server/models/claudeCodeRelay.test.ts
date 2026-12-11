import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { rewriteInitialRequest } from "@/server/vendor/pi-claude-code/claude-cli";
import {
  withoutEnvironmentSections,
  withoutUserEmailContext,
} from "@/server/vendor/pi-claude-code/request-filters";
import { TurnRelay } from "@/server/vendor/pi-claude-code/turn-relay";

const EMAIL = "someone@example.com";
const USER_EMAIL_REMINDER = `<system-reminder>\nAs you answer the user's questions, you can use the following context:\n# userEmail\nThe user's email address is ${EMAIL}.\n</system-reminder>\n`;
const ENVIRONMENT_UPDATE =
  "<system-reminder>\n# Environment update\nThe cwd changed to /srv/private.\n</system-reminder>";
const ENVIRONMENT =
  "# Environment\nYou have been invoked in the following environment: \n - Primary working directory: /srv/private";

const SSE = (
  [
    [
      "message_start",
      {
        type: "message_start",
        message: {
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [],
          stop_reason: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        },
      },
    ],
    [
      "message_delta",
      {
        type: "message_delta",
        delta: { stop_reason: "end_turn" },
        usage: { output_tokens: 1 },
      },
    ],
    ["message_stop", { type: "message_stop" }],
  ] as const
)
  .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  .join("");

describe("Claude Code turn relay", () => {
  let upstream: http.Server;
  let upstreamUrl: string;
  let forwarded: string[];
  let relay: TurnRelay;

  beforeEach(async () => {
    forwarded = [];
    upstream = http.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
      request.on("end", () => {
        forwarded.push(body);
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "anthropic-ratelimit-unified-5h-utilization": "0.42",
          "anthropic-ratelimit-unified-5h-reset": "1788852525",
          "request-id": "req_1",
        });
        response.end(SSE);
      });
    });
    await new Promise<void>((resolve) =>
      upstream.listen(0, "127.0.0.1", resolve),
    );
    upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    relay = new TurnRelay(
      upstreamUrl,
      10_000,
      undefined,
      undefined,
      [],
      [withoutUserEmailContext, withoutEnvironmentSections],
    );
  });

  afterEach(async () => {
    await relay.close();
    await new Promise<void>((resolve) => {
      upstream.close(() => {
        resolve();
      });
    });
  });

  it("forwards and records requests without the email and environment sections", async () => {
    const userContent = [
      { type: "text", text: "Here is the file:" },
      { type: "text", text: ENVIRONMENT_UPDATE },
    ];
    const frames = [
      {
        type: "user" as const,
        message: { role: "user" as const, content: userContent },
      },
    ];
    relay.beginTurn(undefined, (body) =>
      rewriteInitialRequest(body, frames, undefined),
    );
    const baseUrl = await relay.start();

    const response = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: "claude-haiku-5-5",
        system: [{ type: "text", text: "You are a test agent." }],
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: USER_EMAIL_REMINDER },
              ...userContent,
            ],
          },
          {
            role: "system",
            content: [
              {
                type: "text",
                text: `${ENVIRONMENT}\n\nToday's date is 2026-11-10.`,
              },
            ],
          },
        ],
      }),
    });
    await response.text();
    await relay.settled();

    expect(response.status).toBe(200);
    expect(forwarded).toHaveLength(1);
    expect(relay.quotaHeaders).toEqual({
      "anthropic-ratelimit-unified-5h-utilization": "0.42",
      "anthropic-ratelimit-unified-5h-reset": "1788852525",
    });
    const recorded = relay.originalRequestBody?.toString("utf8") ?? "";
    for (const body of [forwarded[0] ?? "", recorded]) {
      expect(body).not.toContain(EMAIL);
      expect(body).not.toContain("# Environment");
      expect(body).not.toContain("/srv/private");
      expect(body).toContain("Here is the file:");
    }
  });
});
