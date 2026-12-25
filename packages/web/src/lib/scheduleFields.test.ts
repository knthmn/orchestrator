import { describe, expect, it } from "vite-plus/test";

import { readCron, writeCron } from "./scheduleFields";

describe("schedule fields", () => {
  it.each([
    ["5 * * * *", { frequency: "hourly", minute: "5" }],
    ["30 7 * * *", { frequency: "daily", time: "07:30" }],
    ["0 8 * * 1-5", { frequency: "weekdays", time: "08:00" }],
    ["0 16 * * 1,3,5", { frequency: "weekly", days: [1, 3, 5] }],
    ["15 9 28 * *", { frequency: "monthly", dayOfMonth: "28" }],
  ])("reads %s into fields and writes it back", (cron, expected) => {
    const fields = readCron(cron);
    expect(fields).toMatchObject(expected);
    expect(writeCron(fields)).toEqual({ cron });
  });

  it("reads Sunday written as 0 or 7", () => {
    expect(readCron("0 9 * * 0").days).toEqual([7]);
    expect(readCron("0 9 * * 6-7").days).toEqual([6, 7]);
  });

  it.each([
    "15 8,13 1-7 * 1",
    "*/5 * * * *",
    "0 9 1 1 *",
    "0 9 * * MON",
    "0 9 1 * 1",
    "0 9 * *",
    "0 * * * 1",
  ])("keeps %s as a custom expression", (cron) => {
    expect(readCron(cron).frequency).toBe("custom");
    expect(writeCron(readCron(cron))).toEqual({ cron });
  });

  it("names the field that is not valid", () => {
    const weekly = readCron("0 9 * * 1");
    expect(writeCron({ ...weekly, days: [] })).toEqual({ problem: "days" });
    expect(writeCron({ ...weekly, time: "" })).toEqual({ problem: "time" });
    expect(writeCron({ ...weekly, frequency: "hourly", minute: "60" })).toEqual(
      { problem: "minute" },
    );
    expect(
      writeCron({ ...weekly, frequency: "monthly", dayOfMonth: "0" }),
    ).toEqual({ problem: "dayOfMonth" });
  });
});
