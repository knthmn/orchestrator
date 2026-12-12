import { describe, expect, it } from "vite-plus/test";

import {
  AgentAnalyticsFilters,
  matchesAgentAnalyticsFilters,
} from "./agentAnalyticsFilters";

const creator = "ef4f0b3e-a6aa-4ce1-b5c4-281759751469";
const agent = {
  kind: "build",
  tags: ["project:one", "web"],
  createdByAgentId: creator,
} as const;

describe("agent analytics filters", () => {
  it("accepts a single tag link and deduplicates multi-select URL values", () => {
    expect(AgentAnalyticsFilters.parse({ tag: " Review " })).toEqual({
      tag: ["review"],
    });
    expect(
      AgentAnalyticsFilters.parse({
        tag: ["WEB", "web"],
        kind: "invalid",
        createdBy: "invalid",
      }),
    ).toEqual({ tag: ["web"], kind: undefined, createdBy: undefined });
  });
  it("combines the dimensions and matches any selected value within a dimension", () => {
    const row = { ...agent, tags: [...agent.tags] };
    const filters = AgentAnalyticsFilters.parse({
      kind: ["build", "plan"],
      tag: ["project:one", "another"],
      createdBy: creator,
    });
    expect(matchesAgentAnalyticsFilters(row, filters)).toBe(true);
    expect(
      matchesAgentAnalyticsFilters({ ...row, createdByAgentId: null }, filters),
    ).toBe(false);
    expect(
      matchesAgentAnalyticsFilters({ ...row, tags: ["other"] }, filters),
    ).toBe(false);
    expect(
      matchesAgentAnalyticsFilters({ ...row, kind: "general" }, filters),
    ).toBe(false);
    expect(
      matchesAgentAnalyticsFilters(
        { ...row, tags: [], createdByAgentId: null },
        {},
      ),
    ).toBe(true);
  });
});
