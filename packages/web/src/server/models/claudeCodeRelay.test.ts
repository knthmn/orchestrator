import http from "node:http";
import type { AddressInfo } from "node:net";

import {
  fauxAssistantMessage,
  fauxToolCall,
  type Message,
} from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { rewriteInitialRequest } from "@/server/vendor/pi-claude-code/claude-cli";
import { CLAUDE_CODE_MODELS } from "@/server/vendor/pi-claude-code/model-catalog";
import {
  withoutEnvironmentSections,
  withoutUserEmailContext,
} from "@/server/vendor/pi-claude-code/request-filters";
import {
  prepareFrames,
  prepareMessages,
  prepareNativeTranscript,
} from "@/server/vendor/pi-claude-code/transcript";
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

  async function send(body: unknown) {
    const baseUrl = await relay.start();

    const response = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    await response.text();
    await relay.settled();

    expect(response.status).toBe(200);
    expect(forwarded).toHaveLength(1);
  }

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
    await send({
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
    });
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

  describe.each([2, 3])("replay with %i user messages", (users) => {
    it.each(["user", "repeated date", "new date"])(
      "forwards four cache markers after a prompt change when Claude Code marks the %s",
      async (marked) => {
        const model = CLAUDE_CODE_MODELS.find(
          (entry) => entry.id === "default",
        );
        if (!model) throw new Error("Missing default model");
        const history: Message[] = [
          {
            role: "system",
            content: "Initial prompt",
            toolsAdded: [
              {
                name: "inspect",
                description: "Inspect",
                parameters: { type: "object" },
              },
            ],
            timestamp: 0,
          },
          { role: "user", content: "Start", timestamp: 0 },
          {
            ...fauxAssistantMessage([
              {
                type: "thinking",
                thinking: "quiet",
                thinkingSignature: "sig",
              },
              { type: "text", text: "Started" },
            ]),
            api: model.api,
            provider: model.provider,
            model: model.id,
            responseModel: "claude-sonnet-5-5",
          },
          { role: "user", content: "Continue", timestamp: 0 },
        ];
        if (users === 3) {
          history.push(
            fauxAssistantMessage(
              fauxToolCall(
                "inspect",
                { cache_control: "no-store" },
                { id: "call" },
              ),
            ),
            {
              role: "toolResult",
              toolCallId: "call",
              toolName: "inspect",
              content: [{ type: "text", text: "done" }],
              isError: false,
              timestamp: 0,
            },
          );
        }
        history.push(
          fauxAssistantMessage([], { stopReason: "error" }),
          { role: "user", content: "Retry", timestamp: 0 },
          fauxAssistantMessage([], { stopReason: "error" }),
          { role: "user", content: "Again", timestamp: 0 },
          {
            role: "system",
            content: "",
            sections: { instructions: "Use new instructions" },
            timestamp: 0,
          },
        );
        const prepared = prepareMessages(history, model);
        const frames = prepareFrames(prepared);
        const plan = prepareNativeTranscript(prepared, true);
        if (!plan) throw new Error("Missing native transcript");
        const marker = { type: "ephemeral", ttl: "1h" };
        const markedText = (text: string) => ({
          type: "text",
          text,
          cache_control: marker,
        });
        const today = "Today's date is 2026-01-01.";
        const tomorrow = "Today's date is 2026-01-02.";
        const initial = {
          role: "system",
          content: [markedText(`${ENVIRONMENT}\n\n${today}`)],
        };
        const messages: { role: string; content: unknown[] }[] = frames.map(
          (frame) => structuredClone(frame.message),
        );
        messages.splice(1, 0, {
          role: "system",
          content: [{ type: "text", text: ENVIRONMENT }],
        });
        if (marked === "user") {
          messages.at(-1)?.content.push(markedText(USER_EMAIL_REMINDER));
        } else {
          messages.push({
            role: "system",
            content: [markedText(marked === "new date" ? tomorrow : today)],
          });
        }
        relay.beginTurn(undefined, (body) =>
          rewriteInitialRequest(body, frames, [initial], plan.systemInjections),
        );
        await send({
          system: [markedText("Identity"), markedText("Prompt")],
          tools: plan.requestTools,
          messages,
        });
        const body = forwarded[0] ?? "";
        type Block = { cache_control?: unknown };
        const request = JSON.parse(body) as {
          system: Block[];
          tools: Block[];
          messages: { role: string; content: Block[] | string }[];
        };
        const markedBlocks = (blocks: Block[] | string) =>
          typeof blocks === "string"
            ? []
            : blocks.filter((block) => block.cache_control !== undefined);
        expect(
          request.messages.filter((message) => message.role === "user"),
        ).toHaveLength(users);
        expect(markedBlocks(request.tools)).toHaveLength(1);
        expect(markedBlocks(request.system)).toHaveLength(1);
        expect(
          request.messages.flatMap((message) => markedBlocks(message.content)),
        ).toEqual([
          markedText(users === 2 ? today : "Continue"),
          markedText("Again"),
        ]);
        expect(request.messages.at(-1)).toEqual({
          role: "system",
          content: [
            {
              type: "text",
              text: 'Updated system prompt section "instructions":\n\nUse new instructions',
            },
          ],
        });
        expect(body.split(today)).toHaveLength(2);
        expect(body.split(tomorrow)).toHaveLength(
          marked === "new date" ? 2 : 1,
        );
        expect(body).not.toContain(EMAIL);
        expect(body).not.toContain("# Environment");
        expect(body).toContain('"signature":"sig"');
        if (users === 3) expect(body).toContain('"cache_control":"no-store"');
        expect(frames[1]?.message).toMatchObject({
          model: "claude-sonnet-5-5",
        });
      },
    );
  });
});
