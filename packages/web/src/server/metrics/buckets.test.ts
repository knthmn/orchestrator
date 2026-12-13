import { describe, expect, it } from "vite-plus/test";

import {
  bucketAverage,
  bucketStart,
  emptyBucket,
  mergeBuckets,
  observationBucket,
  retainedTiers,
  seriesKey,
  TIERS,
} from "./buckets";
import {
  parseSourcePayload,
  serializeSourcePayload,
  validateObservation,
  type Observation,
} from "./types";

const observation = (overrides: Partial<Observation> = {}): Observation => ({
  metric: "tokens_input",
  labels: { model: "demo", connection: "connection-demo", subagent: "" },
  at: Date.UTC(2026, 0, 1, 12, 0, 7),
  value: 100,
  coverage: "reported",
  sourceKey: "durable:demo:1:0",
  ...overrides,
});

describe("metric buckets", () => {
  it("aligns half-open buckets using UTC epoch arithmetic", () => {
    expect(bucketStart(9999, 10)).toBe(0);
    expect(bucketStart(10000, 10)).toBe(10000);
    expect(bucketStart(-1, 10)).toBe(-10000);
    expect(bucketStart(Date.UTC(2024, 1, 29, 23, 59, 59), 3600)).toBe(
      Date.UTC(2024, 1, 29, 23),
    );
    expect(() => bucketStart(0, 0)).toThrow();
  });

  it("expires only buckets whose end is outside retention", () => {
    const tier = TIERS[0];
    if (!tier) throw new Error("Missing metric tier");
    expect(retainedTiers(0, tier.retentionMs + 9999)).toContain(tier);
    expect(retainedTiers(0, tier.retentionMs + 10000)).not.toContain(tier);
    expect(
      retainedTiers(0, 3 * 86400000).map((entry) => entry.seconds),
    ).toEqual([600, 3600]);
  });

  it("canonicalizes labels and explicit null agents without changing label values", () => {
    const a = observation({ labels: { model: "demo", connection: "c" } });
    const b = observation({ labels: { connection: "c", model: "demo" } });
    expect(seriesKey(a)).toBe(seriesKey(b));
    expect(JSON.parse(seriesKey(a))).toEqual([
      "tokens_input",
      null,
      { connection: "c", model: "demo" },
    ]);
    expect(seriesKey(a)).not.toBe(
      seriesKey(observation({ labels: { model: "other", connection: "c" } })),
    );
  });

  it("merges counts and extrema and weights averages by samples", () => {
    const first = observationBucket(observation({ value: 2 }));
    const pair = mergeBuckets(
      first,
      observationBucket(observation({ value: 4 })),
    );
    const result = mergeBuckets(
      pair,
      observationBucket(observation({ value: 12 })),
    );
    expect(result.sampleCount).toBe(3);
    expect(result.sum).toBe(18);
    expect(result.min).toBe(2);
    expect(result.max).toBe(12);
    expect(bucketAverage(result)).toBe(6);
    expect(mergeBuckets(result, emptyBucket())).toEqual(result);
  });

  it("selects last by event time and deterministic source key rather than arrival", () => {
    const latest = observationBucket(
      observation({ at: 20, sourceKey: "z", value: 3 }),
    );
    const late = observationBucket(
      observation({ at: 10, sourceKey: "zz", value: 2 }),
    );
    const tie = observationBucket(
      observation({ at: 20, sourceKey: "a", value: 1 }),
    );
    expect(mergeBuckets(latest, late).lastValue).toBe(3);
    expect(mergeBuckets(latest, tie).lastValue).toBe(3);
    expect(mergeBuckets(tie, latest).lastValue).toBe(3);
  });

  it("keeps reported zero, missing and unknown coverage distinct", () => {
    const missing = observationBucket(
      validateObservation({
        ...observation(),
        value: undefined,
        coverage: "missing",
      }),
    );
    expect(missing.sampleCount).toBe(0);
    expect(missing.sum).toBeNull();
    expect(missing.lastAt).toBeNull();
    expect(bucketAverage(missing)).toBeNull();
    const result = mergeBuckets(
      mergeBuckets(missing, observationBucket(observation({ value: 0 }))),
      observationBucket(observation({ value: 200, coverage: "unknown" })),
    );
    expect(result).toMatchObject({
      sampleCount: 2,
      sum: 200,
      reportedCount: 1,
      missingCount: 1,
      unknownCoverageCount: 1,
    });
  });
});

describe("metric validation", () => {
  it.each([
    { metric: "arbitrary" },
    { metric: "toString" },
    { value: Number.NaN },
    { value: Number.POSITIVE_INFINITY },
    { value: -1 },
    { value: 0.5 },
    { labels: { arbitrary: "x" } },
    { labels: { model: "x".repeat(257) } },
    { labels: { model: "" } },
    { agentId: "not-a-uuid" },
    { sourceKey: "x".repeat(513) },
    { sourceKey: "" },
    { at: Number.NaN },
    { coverage: "missing", value: 1 },
    { coverage: "reported", value: undefined },
  ])("rejects invalid observation %j", (overrides) => {
    expect(() =>
      validateObservation({ ...observation(), ...overrides }),
    ).toThrow();
  });

  it("bounds quota fractions and CPU percentages", () => {
    expect(() =>
      validateObservation(
        observation({
          metric: "quota_used",
          labels: { connection: "c", window: "daily" },
          value: 1.1,
        }),
      ),
    ).toThrow();
    expect(
      validateObservation(
        observation({ metric: "machine_cpu_percent", labels: {}, value: 100 }),
      ).value,
    ).toBe(100);
    expect(() =>
      validateObservation(
        observation({
          metric: "machine_cpu_percent",
          labels: {},
          value: 100.01,
        }),
      ),
    ).toThrow();
  });

  it("round trips a content-free versioned source payload", () => {
    const payload = { version: 1 as const, observations: [observation()] };
    expect(
      parseSourcePayload(JSON.parse(serializeSourcePayload(payload))),
    ).toEqual(payload);
    expect(
      parseSourcePayload({ ...payload, content: "discarded" }),
    ).not.toHaveProperty("content");
    expect(() => parseSourcePayload({ ...payload, version: 2 })).toThrow();
    expect(() =>
      parseSourcePayload({ version: 1, observations: [] }),
    ).toThrow();
  });
});
