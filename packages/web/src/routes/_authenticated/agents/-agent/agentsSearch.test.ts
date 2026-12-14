import { describe, expect, it } from "vite-plus/test";

import { agentsSearchSchema, lastRunBounds, readLastRun } from "./agentsSearch";

describe("agents URL", () => {
  it("restores search, filters, sort and page", () => {
    const value = {
      q: "web",
      kind: ["build"],
      tag: ["project:atlas"],
      createdBy: ["0ca815c6-7677-45e9-9ef6-a128ba2d2bd2"],
      scope: ["team", "web"],
      show: "all",
      states: ["attention", "failed"],
      last: "last-24-hours",
      sort: "memory",
      dir: "desc",
      page: "3",
    };
    const parsed = agentsSearchSchema.parse(value);
    expect(parsed).toEqual({ ...value, page: 3 });
    const range = readLastRun(parsed);
    expect(range).toEqual({ kind: "preset", id: "last-24-hours" });
    expect(lastRunBounds(range, new Date("2026-12-11T12:00:00Z"))).toEqual({
      from: new Date("2026-12-10T12:00:00Z"),
      to: new Date("2026-12-11T12:00:00Z"),
    });
  });
  it("reads a single scope slug from older links", () => {
    expect(agentsSearchSchema.parse({ scope: "team" }).scope).toEqual(["team"]);
  });
  it("rejects malformed input and handles custom ranges", () => {
    const parsed = agentsSearchSchema.parse({
      page: -1,
      show: "unknown",
      states: ["unknown"],
      last: "unknown",
      from: "bad",
    });
    expect(parsed).toEqual({
      page: undefined,
      show: undefined,
      states: undefined,
      last: undefined,
      from: undefined,
    });
    expect(readLastRun(parsed)).toBeNull();
    expect(
      readLastRun({ from: "2026-12-11T12:00:00Z", to: "2026-12-10T12:00:00Z" }),
    ).toBeNull();
    expect(
      readLastRun({ from: "2026-12-10T12:00:00Z", to: "2026-12-11T12:00:00Z" })
        ?.kind,
    ).toBe("range");
  });
});
