import { describe, expect, it } from "vite-plus/test";

import type { AgentDto } from "@/definitions/agent.defn";
import { POOL_IDS } from "@/testModelPools";

import { type AgentRow, agentRows, nextSort, sortRows } from "./agentRows";

const row = (
  name: string,
  machine: Partial<AgentRow["machine"]> = {},
  work: AgentRow["work"] = "idle",
): AgentRow => ({
  agent: { id: name, name, poolId: POOL_IDS.medium } as AgentDto,
  poolName: "Medium",
  scopeName: "",
  scopeSlug: "",
  scopeColor: undefined,
  attention: undefined,
  work,
  activity: undefined,
  machine: { agentId: name, state: "off", ...machine },
});

describe("nextSort", () => {
  it("starts with the column's natural order, reverses, then returns to the default", () => {
    const first = nextSort(undefined, "memory");
    const second = nextSort(first, "memory");
    expect(first).toEqual({ key: "memory", direction: "desc" });
    expect(second).toEqual({ key: "memory", direction: "asc" });
    expect(nextSort(second, "memory")).toBeUndefined();
    expect(nextSort(second, "agent")).toEqual({
      key: "agent",
      direction: "asc",
    });
  });
});

describe("sortRows", () => {
  it("keeps rows without a value last in both directions, and ties in order", () => {
    const rows = [
      row("a"),
      row("b", { state: "on", memoryUsedBytes: 1 }),
      row("c"),
      row("d", { state: "on", memoryUsedBytes: 5 }),
    ];
    const names = (direction: "asc" | "desc") =>
      sortRows(rows, { key: "memory", direction }, "en").map(
        (item) => item.agent.name,
      );
    expect(names("desc")).toEqual(["d", "b", "a", "c"]);
    expect(names("asc")).toEqual(["b", "d", "a", "c"]);
  });
});

describe("agentRows", () => {
  it("gives each row its scope's name and color", () => {
    const [built] = agentRows(
      {
        agents: [
          {
            ...row("a").agent,
            scopeId: "s1",
            archivedAt: null,
            createdAt: new Date(0),
          },
        ],
        machines: [],
        activity: [],
      },
      [],
      new Map([
        ["s1", { name: "Web Shop", slug: "web-shop", color: "teal" as const }],
      ]),
    );
    expect(built).toMatchObject({ scopeName: "Web Shop", scopeColor: "teal" });
  });
});
