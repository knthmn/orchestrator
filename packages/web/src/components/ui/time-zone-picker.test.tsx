import { describe, expect, it } from "vite-plus/test";

import { timeZoneOffset, timeZoneOptions } from "./time-zone-picker";

const december = new Date(Date.UTC(2026, 11, 9));

describe("timeZoneOffset", () => {
  it("formats the offset at a given date", () => {
    expect(timeZoneOffset("Australia/Sydney", december)).toBe("UTC+11:00");
    expect(timeZoneOffset("UTC", december)).toBe("UTC+00:00");
    expect(timeZoneOffset("America/New_York", december)).toBe("UTC-05:00");
  });
});

describe("timeZoneOptions", () => {
  it("lists the browser zone first and includes UTC once", () => {
    const options = timeZoneOptions("Asia/Hong_Kong", december, "Browser");
    expect(options[0]).toMatchObject({
      value: "Asia/Hong_Kong",
      label: "Asia/Hong Kong",
      description: "UTC+08:00 · Browser",
    });
    expect(options.filter((o) => o.value === "UTC")).toHaveLength(1);
    expect(options.filter((o) => o.value === "Asia/Hong_Kong")).toHaveLength(1);
  });
});
