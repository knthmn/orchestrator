import { describe, expect, it } from "vite-plus/test";

import { formatDuration } from "./duration";

describe("formatDuration", () => {
  it("uses the largest units that keep the reading short", () => {
    expect(formatDuration("en", 12_400)).toBe("12 sec");
    expect(formatDuration("en", 4 * 60_000 + 10_000)).toBe("4 min");
    expect(formatDuration("en", 2 * 3_600_000)).toBe("2 hr");
    expect(formatDuration("en", 15 * 3_600_000 + 50 * 60_000)).toBe(
      "15 hr 50 min",
    );
  });
});
