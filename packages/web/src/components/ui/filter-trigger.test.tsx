import { describe, expect, it } from "vite-plus/test";

import { filterSummary } from "./filter-trigger";

describe("filterSummary", () => {
  it("shows up to two values, then the first and a count", () => {
    expect(filterSummary([])).toBe("");
    expect(filterSummary(["Working"])).toBe("Working");
    expect(filterSummary(["Working", "Failed"])).toBe("Working, Failed");
    expect(filterSummary(["Working", "Failed", "Idle"])).toBe("Working +2");
  });
});
