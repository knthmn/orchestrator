import { describe, expect, it } from "vite-plus/test";

import { planWindow, windowDuration } from "./MonitoringService";

const HOUR = 3_600_000;

describe("plan windows", () => {
  it("reads durations from provider window ids", () => {
    expect(windowDuration("5h")).toBe(5 * HOUR);
    expect(windowDuration("7d:opus")).toBe(7 * 24 * HOUR);
    expect(windowDuration("weekly:7d")).toBe(7 * 24 * HOUR);
    expect(windowDuration("extra")).toBeNull();
  });

  it("splits runs by reset and leaves utilization blank early and without a reset", () => {
    const reset1 = 10 * HOUR;
    const reset2 = 15 * HOUR;
    const point = (at: number, value: number | null, reset: number) => ({
      at,
      value,
      lastAt: value === null ? null : at,
      lastSourceKey: value === null ? null : `quota:a|${reset}|e:5h`,
    });
    const window = planWindow(
      "5h",
      [
        point(5 * HOUR + 1000, 0.01, reset1),
        point(7 * HOUR, 0.4, reset1),
        point(8 * HOUR, null, reset1),
        point(9 * HOUR, 0.9, reset1),
        point(10.5 * HOUR, 0.2, reset2),
        point(12 * HOUR, 0.3, 0),
      ],
      12 * HOUR,
    );
    expect(window.points.map((p) => p.utilization)).toEqual([
      null,
      1,
      null,
      1.125,
      null,
      null,
    ]);
    expect(window.points.at(-1)?.used).toBe(0.3);
    expect(window.runs).toEqual([
      { start: 5 * HOUR, reset: reset1, used: 0.9, last: 9 * HOUR },
      { start: 10 * HOUR, reset: reset2, used: 0.2, last: 10.5 * HOUR },
    ]);
  });

  it("keeps one run when the reported reset drifts by seconds", () => {
    const window = planWindow(
      "5h",
      [0, 1, 2].map((i) => ({
        at: 6 * HOUR + i * HOUR,
        value: 0.1 * (i + 1),
        lastAt: 6 * HOUR + i * HOUR,
        lastSourceKey: `quota:a|${10 * HOUR + i * 1500}|e:5h`,
      })),
      9 * HOUR,
    );
    expect(window.runs).toHaveLength(1);
    expect(window.runs[0]?.used).toBeCloseTo(0.3);
  });
});
