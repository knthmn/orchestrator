import { describe, expect, it } from "vite-plus/test";

import { extractModelUsage } from "./modelUsage";

const NOW = Date.UTC(2026, 0, 1);
const identity = {
  sessionKey: 7,
  entryId: 9010,
  agentId: "00000000-0000-4000-8000-000000000001",
  subagent: "",
};
const assistant = (changes: Record<string, unknown> = {}) => ({
  role: "assistant",
  model: "default",
  provider: "demo",
  timestamp: NOW,
  stopReason: "stop",
  usage: {
    input: 0,
    output: 2,
    cacheRead: 3,
    cacheWrite: 0,
    cost: { total: 0 },
  },
  content: [{ type: "text", text: "synthetic private content" }],
  ...changes,
});

describe("extractModelUsage", () => {
  it("extracts every model result with stable original array indices and literal aliases", () => {
    const entry = {
      model: [
        { role: "user" },
        assistant(),
        assistant({ stopReason: "aborted" }),
      ],
    };
    const sources = extractModelUsage(entry, identity, NOW);
    expect(sources.map((source) => source.sourceKey)).toEqual([
      "durable:7:9010:1",
      "durable:7:9010:2",
    ]);
    expect(sources[0]?.payload.observations[0]).toMatchObject({
      labels: { model: "default", connection: "demo", subagent: "" },
      metric: "model_calls",
      value: 1,
    });
    expect(sources[1]?.payload.observations[1]).toMatchObject({
      metric: "model_errors",
      value: 0,
    });
    expect(JSON.stringify(sources)).not.toContain("synthetic private content");
    expect(JSON.stringify(sources)).not.toContain("stopReason");
  });

  it("never claims normalized numeric usage was explicitly reported", () => {
    const source = extractModelUsage(
      { model: [assistant()] },
      identity,
      NOW,
    )[0];
    expect(
      source?.payload.observations
        .slice(2)
        .map((observation) => observation.coverage),
    ).toEqual(Array(5).fill("unknown"));
    expect(source?.payload.observations[2]).toMatchObject({
      metric: "tokens_input",
      value: 0,
      coverage: "unknown",
    });
  });

  it("handles each absent or invalid field independently", () => {
    const source = extractModelUsage(
      {
        model: [
          assistant({
            usage: {
              input: 7,
              output: -1,
              cacheRead: Infinity,
              cacheWrite: 1.5,
              cost: { total: NaN },
            },
          }),
        ],
      },
      identity,
      NOW,
    )[0];
    expect(source?.payload.observations[2]).toMatchObject({
      value: 7,
      coverage: "unknown",
    });
    for (const observation of source?.payload.observations.slice(3) ?? []) {
      expect(observation.coverage).toBe("missing");
      expect(observation.value).toBeUndefined();
    }
  });

  it("does not invent timestamps or import results outside retention", () => {
    const model = [
      assistant({ timestamp: undefined }),
      assistant({ timestamp: NOW + 1 }),
      assistant({ timestamp: NOW - 365 * 86400000 - 1 }),
      assistant({ timestamp: "2026-01-01" }),
    ];
    expect(extractModelUsage({ model }, identity, NOW)).toEqual([]);
    expect(
      extractModelUsage(
        { model: [assistant({ timestamp: NOW - 365 * 86400000 })] },
        identity,
        NOW,
      ),
    ).toHaveLength(0);
    expect(
      extractModelUsage(
        { model: [assistant({ timestamp: NOW - 365 * 86400000 + 1 })] },
        identity,
        NOW,
      ),
    ).toHaveLength(1);
    expect(
      extractModelUsage(
        { model: [assistant({ timestamp: NOW })] },
        identity,
        NOW,
      ),
    ).toHaveLength(1);
  });

  it("omits unavailable identities without colliding with literal unknown labels", () => {
    const source = extractModelUsage(
      { model: [assistant({ provider: "bad\u0000label", model: "" })] },
      { ...identity, subagent: undefined },
      NOW,
    )[0];
    expect(source?.payload.observations[0]?.labels).toEqual({});
    const namedUnknown = extractModelUsage(
      { model: [assistant({ provider: "unknown", model: "unknown" })] },
      { ...identity, subagent: "unknown" },
      NOW,
    )[0];
    expect(namedUnknown?.payload.observations[0]?.labels).toEqual({
      connection: "unknown",
      model: "unknown",
      subagent: "unknown",
    });
  });

  it("counts all-zero error results without including error messages", () => {
    const source = extractModelUsage(
      {
        model: [
          assistant({
            stopReason: "error",
            errorMessage: "private error",
            usage: { input: 0 },
          }),
        ],
      },
      identity,
      NOW,
    )[0];
    expect(source?.payload.observations[1]?.value).toBe(1);
    expect(JSON.stringify(source)).not.toContain("private error");
  });
});
