import { describe, expect, it } from "vite-plus/test";

import { messageDateRange, messageFilters, messagesSearch } from "./search";

const agent = "00000000-0000-4000-8000-000000000001";
const other = "00000000-0000-4000-8000-000000000002";

describe("message URL filters", () => {
  it("preserves old agent links and lets a multi-selection replace them", () => {
    expect(messageFilters({ agent }, new Date()).agentIds).toEqual([agent]);
    expect(
      messageFilters({ agent, agents: [other] }, new Date()).agentIds,
    ).toEqual([other]);
  });

  it("preserves over-limit search text instead of silently dropping the filter", () => {
    const q = "x".repeat(1001);
    expect(messagesSearch.parse({ q }).q).toBe(q);
  });

  it("reads one scope or sender from older links as a list", () => {
    expect(
      messagesSearch.parse({ scope: agent, sender: ["user", "user"] }),
    ).toEqual({ scope: [agent], sender: ["user"] });
  });

  it("ignores malformed URL values", () => {
    expect(
      messagesSearch.parse({
        agents: ["bad"],
        scope: "bad",
        sender: "bad",
        period: "bad",
        from: "bad",
      }),
    ).toEqual({});
    expect(
      messageDateRange({
        from: "2026-12-10T00:00:00Z",
        to: "2026-12-09T00:00:00Z",
      }),
    ).toBeNull();
  });

  it("resolves relative dates when querying and preserves all filters", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(
      messageFilters(
        {
          agents: [agent, other],
          scope: [agent],
          sender: ["external", "user"],
          q: "find",
          period: "last-hour",
        },
        now,
      ),
    ).toEqual({
      agentIds: [agent, other],
      scopeIds: [agent],
      senderKinds: ["external", "user"],
      search: "find",
      from: new Date("2026-12-10T11:00:00Z"),
      to: now,
    });
  });
});
