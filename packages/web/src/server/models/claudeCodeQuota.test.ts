import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import { describe, expect, it } from "vite-plus/test";

import { claudeCodeQuota } from "@/server/models/claudeCodeQuota";
import { quotaDto } from "@/server/models/quotaDto";

const HEADERS = {
  "anthropic-ratelimit-unified-status": "allowed",
  "anthropic-ratelimit-unified-5h-status": "allowed",
  "anthropic-ratelimit-unified-5h-utilization": "0.42",
  "anthropic-ratelimit-unified-5h-reset": "1788852525",
  "anthropic-ratelimit-unified-7d-status": "allowed",
  "anthropic-ratelimit-unified-7d-utilization": "0.13",
  "anthropic-ratelimit-unified-7d-reset": "1789300000",
  "anthropic-ratelimit-unified-representative-claim": "five_hour",
  "anthropic-ratelimit-unified-overage-status": "rejected",
  "anthropic-ratelimit-unified-overage-disabled-reason": "org_level_disabled",
};

const answer = (headers?: Record<string, string>): AssistantMessage =>
  ({
    role: "assistant",
    content: [{ type: "text", text: "Hi" }],
    stopReason: "stop",
    diagnostics:
      headers === undefined
        ? []
        : [
            {
              type: "claude-code.quota-headers",
              timestamp: 0,
              details: headers,
            },
          ],
  }) as never;

describe("Claude Code quota adapter", () => {
  it("matches only Claude Code models", () => {
    expect(
      claudeCodeQuota.matches({
        provider: "conn-work00000000",
        model: { api: "claude-code-stream-json" } as Model<never>,
      }),
    ).toBe(true);
    expect(
      claudeCodeQuota.matches({
        provider: "conn-work00000000",
        model: { api: "anthropic-messages" } as Model<never>,
      }),
    ).toBe(false);
  });

  it("reads the quota headers the relay kept on the answer", () => {
    const observation = claudeCodeQuota.fromMessage?.(answer(HEADERS));

    expect(
      observation?.windows.map((window) => [window.id, window.used]),
    ).toEqual([
      ["5h", 0.42],
      ["7d", 0.13],
      ["overage", undefined],
    ]);
  });

  it("reads nothing from an answer without quota headers", () => {
    expect(claudeCodeQuota.fromMessage?.(answer())).toBeUndefined();
    expect(
      claudeCodeQuota.fromMessage?.({
        role: "assistant",
        content: [],
      } as never),
    ).toBeUndefined();
  });

  it("shows extra usage apart from the windows", () => {
    const observation = claudeCodeQuota.fromMessage?.(answer(HEADERS));
    if (observation === undefined) throw new Error("No observation");

    const dto = quotaDto(
      "conn-work00000000",
      {
        ...observation,
        account: "conn-work00000000",
        provider: "conn-work00000000",
      },
      1_788_840_000_000,
    );

    expect(dto.windows.map((window) => window.id)).toEqual(["5h", "7d"]);
    expect(dto.windows[0]).toMatchObject({
      used: 0.42,
      durationMs: 5 * 3_600_000,
      resetsAt: new Date(1_788_852_525_000).toISOString(),
    });
    expect(dto.extraUsage).toEqual({ enabled: false, used: null, limit: null });
  });

  it("shows a window that has reset as empty, and drops an unreadable time", () => {
    const dto = quotaDto(
      "conn-work00000000",
      {
        account: "conn-work00000000",
        provider: "conn-work00000000",
        observedAt: 1_000,
        source: "headers",
        windows: [
          {
            id: "5h",
            observedAt: 1_000,
            source: "headers",
            kind: "rolling",
            durationMs: 5 * 3_600_000,
            used: 1,
            resetsAt: 2_000,
            status: "exhausted",
          },
          {
            id: "7d",
            observedAt: 1_000,
            source: "headers",
            kind: "rolling",
            used: 0.5,
            resetsAt: 9e18,
          },
        ],
      },
      3_000,
    );

    expect(dto.windows).toEqual([
      {
        id: "5h",
        used: 0,
        durationMs: 5 * 3_600_000,
        resetsAt: null,
        status: null,
      },
      { id: "7d", used: 0.5, durationMs: null, resetsAt: null, status: null },
    ]);
  });
});
