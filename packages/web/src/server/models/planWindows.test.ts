import { describe, expect, it } from "vite-plus/test";

import { planWindow, windowDuration } from "./planWindows";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const point = (at: number, value: number | null, reset: number) => ({
  value,
  lastAt: value === null ? null : at,
  lastSourceKey: value === null ? null : `quota:a|${reset}|e:5h`,
});

describe("plan windows", () => {
  it("reads durations from provider window ids", () => {
    expect(windowDuration("5h")).toBe(5 * HOUR);
    expect(windowDuration("7d:opus")).toBe(7 * DAY);
    expect(windowDuration("weekly:7d")).toBe(7 * DAY);
    expect(windowDuration("extra")).toBeNull();
  });

  it("splits windows by reset, keeps the last reading, and skips gaps and unknown resets", () => {
    const now = 12 * HOUR;
    const window = planWindow(
      "5h",
      5 * HOUR,
      [
        point(5 * HOUR + 1000, 0.01, 10 * HOUR),
        point(7 * HOUR, 0.4, 10 * HOUR),
        point(8 * HOUR, null, 10 * HOUR),
        point(9 * HOUR, 1, 10 * HOUR),
        point(9.5 * HOUR, 1, 10 * HOUR),
        point(10.1 * HOUR, 0.1, 15 * HOUR),
        point(11.2 * HOUR, 0.3, 15 * HOUR),
        point(11.9 * HOUR, 0.5, 0),
      ],
      now,
    );
    expect(window.past).toEqual([
      { start: 5 * HOUR, reset: 10 * HOUR, used: 1, ranOutAt: 9 * HOUR },
    ]);
    expect(window.current).toEqual({
      start: 10 * HOUR,
      reset: 15 * HOUR,
      used: 0.3,
      at: 11.2 * HOUR,
      earlier: { at: 10.1 * HOUR, used: 0.1 },
      readings: [
        { at: 10.1 * HOUR, used: 0.1 },
        { at: 11.2 * HOUR, used: 0.3 },
      ],
    });
  });

  it("keeps one window when the reported reset drifts by up to 1%", () => {
    const window = planWindow(
      "7d",
      7 * DAY,
      [0, 1, 2].map((i) =>
        point(DAY + i * DAY, 0.1 * (i + 1), 8 * DAY + i * 0.004 * 7 * DAY),
      ),
      20 * DAY,
    );
    expect(window.past).toHaveLength(1);
    expect(window.past[0]?.used).toBeCloseTo(0.3);
    expect(window.current).toBeNull();
  });

  it("keeps the last 12 weekly windows and 5-hour windows of the last 7 days", () => {
    const now = 100 * DAY;
    const weekly = planWindow(
      "7d",
      7 * DAY,
      Array.from({ length: 14 }, (_, i) =>
        point(now - (i + 1) * 7 * DAY + 2 * DAY, 0.5, now - i * 7 * DAY + DAY),
      ),
      now,
    );
    expect(weekly.past).toHaveLength(12);
    expect(weekly.current?.reset).toBe(now + DAY);
    const short = planWindow(
      "5h",
      5 * HOUR,
      Array.from({ length: 60 }, (_, i) =>
        point(now - (i + 1) * 5 * HOUR + HOUR, 0.2, now - i * 5 * HOUR),
      ),
      now,
    );
    expect(short.past.every((w) => w.reset > now - 7 * DAY)).toBe(true);
    expect(short.past).toHaveLength(34);
  });

  it("uses the newest account's live window after a re-sign-in", () => {
    const now = 10 * DAY;
    const reading = (
      account: string,
      at: number,
      used: number,
      reset: number,
    ) => ({
      value: used,
      lastAt: at,
      lastSourceKey: `quota:${account}|${reset}|e:7d`,
    });
    const window = planWindow(
      "7d",
      7 * DAY,
      [
        reading("conn-a", 6 * DAY, 0.9, 12 * DAY),
        reading("conn-a:g2", 9 * DAY, 0.1, 12 * DAY + 2 * 60_000),
      ],
      now,
    );
    expect(window.current).toMatchObject({ used: 0.1, at: 9 * DAY });
    expect(
      planWindow(
        "7d",
        7 * DAY,
        [reading("conn-a", 6 * DAY, 0.9, 12 * DAY)],
        now,
        "conn-a:g2",
      ).current,
    ).toBeNull();
  });

  it("keeps past weekly windows within 12 windows of the current start", () => {
    const now = 200 * DAY;
    const reset = (i: number) => now + DAY - i * 7 * DAY;
    const window = planWindow(
      "7d",
      7 * DAY,
      [0, 1, 13, 14].map((i) => point(reset(i) - DAY, 0.5, reset(i))),
      now,
    );
    expect(window.past.map((p) => p.reset)).toEqual([reset(1)]);
  });

  it("leaves the hour-earlier reading empty without a reading an hour before", () => {
    const window = planWindow(
      "5h",
      5 * HOUR,
      [point(HOUR, 0.1, 5 * HOUR), point(3.5 * HOUR, 0.4, 5 * HOUR)],
      4 * HOUR,
    );
    expect(window.current?.earlier).toBeNull();
  });
});
