import { describe, expect, it } from "vite-plus/test";

import { planForecast, planVerdict } from "./planForecast";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("plan forecast", () => {
  it("shows nothing but the reset in the first quarter of a window", () => {
    const f = planForecast(
      { start: 0, reset: 5 * HOUR, used: 0.6, at: HOUR },
      HOUR,
    );
    expect(f.state).toBe("early");
  });

  it("projects at the average rate and reports running out before the reset", () => {
    const ok = planForecast(
      { start: 0, reset: 10 * HOUR, used: 0.2, at: 5 * HOUR },
      5 * HOUR,
    );
    expect(ok).toMatchObject({ state: "ok", elapsed: 0.5 });
    if (ok.state !== "idle") expect(ok.projected).toBeCloseTo(0.4);
    const out = planForecast(
      { start: 0, reset: 10 * HOUR, used: 0.8, at: 5 * HOUR },
      5 * HOUR,
    );
    expect(out.state).toBe("runsOut");
    if (out.state !== "idle") expect(out.runsOutIn).toBeCloseTo(1.25 * HOUR);
  });

  it("flags a faster last hour at 1.4 times the average and uses it when it runs out sooner", () => {
    const f = planForecast(
      {
        start: 0,
        reset: 10 * HOUR,
        used: 0.5,
        at: 5 * HOUR,
        earlier: { at: 4 * HOUR, used: 0.35 },
      },
      5 * HOUR,
    );
    expect(f).toMatchObject({ state: "runsOut", faster: true });
    const slow = planForecast(
      {
        start: 0,
        reset: 10 * HOUR,
        used: 0.5,
        at: 5 * HOUR,
        earlier: { at: 4 * HOUR, used: 0.4 },
      },
      5 * HOUR,
    );
    expect(slow).toMatchObject({ faster: false });
  });

  it("reports ran out and idle windows", () => {
    expect(
      planForecast(
        { start: 0, reset: 5 * HOUR, used: 1, at: 2 * HOUR },
        3 * HOUR,
      ).state,
    ).toBe("ranOut");
    expect(planForecast(null, 0).state).toBe("idle");
    expect(
      planForecast({ start: 0, reset: HOUR, used: 0.2, at: 0 }, 2 * HOUR).state,
    ).toBe("idle");
  });
});

describe("plan verdict", () => {
  const weekly = (used: number[], ranOut = 0) => ({
    durationMs: 7 * DAY,
    past: used.map((u, i) => ({
      reset: (i + 1) * 7 * DAY,
      used: u,
      ranOutAt: i < ranOut ? i * 7 * DAY + DAY : null,
    })),
  });
  it("calls a plan overused when weekly limits ran out twice", () => {
    expect(planVerdict([weekly([1, 1, 0.5], 2)])).toEqual({
      kind: "overused",
      ranOut: 2,
      weeks: 3,
    });
  });
  it("counts a week once when two weekly limits ran out in it", () => {
    expect(planVerdict([weekly([1, 0.5], 1), weekly([1, 0.5], 1)])).toBeNull();
    expect(
      planVerdict([weekly([1, 0.5, 1, 0.5], 1), weekly([0.5, 0.5, 1, 0.5], 0)]),
    ).toBeNull();
  });
  it("counts weeks across weekly limits with different resets", () => {
    const limit = (reset: number) => ({
      durationMs: 7 * DAY,
      past: [{ reset, used: 1, ranOutAt: reset - DAY }],
    });
    expect(planVerdict([limit(10 * DAY), limit(13 * DAY)])).toEqual({
      kind: "overused",
      ranOut: 2,
      weeks: 2,
    });
  });
  it("calls a plan underused only with four weeks of typical use under half", () => {
    expect(planVerdict([weekly([0.2, 0.3, 0.1])])).toBeNull();
    expect(planVerdict([weekly([0.2, 0.3, 0.1, 0.4])])).toEqual({
      kind: "underused",
      typical: 0.25,
    });
    expect(planVerdict([weekly([0.6, 0.7, 0.5, 0.8])])).toBeNull();
  });
});
