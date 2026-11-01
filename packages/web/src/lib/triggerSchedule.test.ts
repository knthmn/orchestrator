import { describe, expect, it } from "vite-plus/test";

import {
  checkSchedule,
  describeSchedule,
  nextRunAfter,
  nextRuns,
} from "@/lib/triggerSchedule";

describe("trigger schedules", () => {
  const weekdays = {
    type: "cron",
    cron: "0 9 * * 1-5",
    timeZone: "Australia/Sydney",
  } as const;

  it("checks cron expressions and time zones", () => {
    expect(checkSchedule(weekdays)).toEqual({ type: "ok" });
    expect(checkSchedule({ ...weekdays, cron: "0 0 9 * * 1" }).type).toBe(
      "INVALID_SCHEDULE",
    );
    expect(checkSchedule({ ...weekdays, cron: "99 * * * *" }).type).toBe(
      "INVALID_SCHEDULE",
    );
    expect(checkSchedule({ ...weekdays, timeZone: "Nowhere" }).type).toBe(
      "INVALID_TIME_ZONE",
    );
  });

  it("computes the next runs in the time zone", () => {
    expect(nextRunAfter(weekdays, new Date("2026-01-02T00:00:00Z"))).toEqual(
      new Date("2026-01-04T22:00:00Z"),
    );
    expect(
      nextRuns(weekdays, 2, new Date("2026-01-02T00:00:00Z")),
    ).toHaveLength(2);
    const once = { type: "once", runAt: "2026-01-01T10:00:00.000Z" } as const;
    expect(nextRunAfter(once, new Date("2026-01-01T00:00:00Z"))).toEqual(
      new Date(once.runAt),
    );
    expect(nextRunAfter(once, new Date("2026-01-02T00:00:00Z"))).toBeNull();
  });

  it("describes schedules", () => {
    expect(describeSchedule(weekdays)).toBe(
      "At 09:00, Monday through Friday (Australia/Sydney)",
    );
    expect(
      describeSchedule(
        { type: "once", runAt: "2026-01-01T10:00:00.000Z" },
        { timeZone: "UTC" },
      ),
    ).toBe("Jan 1, 2026, 10:00 AM (UTC)");
  });
});
