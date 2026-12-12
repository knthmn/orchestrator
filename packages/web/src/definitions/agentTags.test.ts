import { describe, expect, it } from "vite-plus/test";

import { AgentTags } from "./agent.defn";

describe("AgentTags", () => {
  it("normalizes and deduplicates labels without splitting hierarchy characters", () => {
    expect(AgentTags.parse([" A:team/Web_2-3 ", "a:team/web_2-3"])).toEqual([
      "a:team/web_2-3",
    ]);
    expect(AgentTags.parse([])).toEqual([]);
  });
  it("rejects blank, invalid and oversized labels and lists", () => {
    for (const input of [
      [" "],
      ["bad x"],
      ["a.b"],
      ["🐈"],
      ["a".repeat(41)],
      Array.from({ length: 11 }, (_, i) => `t${i}`),
    ]) {
      expect(AgentTags.safeParse(input).success).toBe(false);
    }
    expect(
      AgentTags.safeParse(
        Array.from({ length: 10 }, (_, i) => `${i}${"x".repeat(39)}`),
      ).success,
    ).toBe(true);
  });
});
