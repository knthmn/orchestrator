import { describe, expect, it } from "vite-plus/test";

import { labelledBands, niceTicks } from "./MetricGraph";
import { timeTicks } from "./timeTicks";

describe("graph helpers", () => {
  it("labels only the widest band of each kind and drops a crowded second label", () => {
    const wide = { kind: "not_recorded" as const, from: 0, to: 300 };
    const narrow = { kind: "not_recorded" as const, from: 500, to: 520 };
    const off = { kind: "off" as const, from: 600, to: 700 };
    const near = { kind: "off" as const, from: 310, to: 350 };
    expect(labelledBands([wide, narrow, off], 1000)).toEqual(
      new Set([wide, off]),
    );
    expect(labelledBands([wide, near], 1000)).toEqual(new Set([wide]));
    expect(labelledBands([{ ...narrow, to: 510 }], 1000)).toEqual(new Set());
  });

  it("uses round ticks for counts and bytes", () => {
    expect(niceTicks(7, true, false)).toEqual([0, 2, 4, 6, 8]);
    expect(niceTicks(0, true, false)).toEqual([0, 1]);
    expect(niceTicks(3.5 * 1024 ** 3, false, true).at(-1)).toBe(4 * 1024 ** 3);
  });

  it("places a few evenly spaced time ticks inside the range", () => {
    const from = Date.UTC(2026, 0, 1, 0, 7);
    const ticks = timeTicks(from, from + 24 * 3_600_000);
    expect(ticks.length).toBeGreaterThan(1);
    expect(ticks.length).toBeLessThanOrEqual(5);
    expect(
      new Set(ticks.slice(1).map((t, i) => t - (ticks[i] ?? 0))).size,
    ).toBe(1);
  });
});
