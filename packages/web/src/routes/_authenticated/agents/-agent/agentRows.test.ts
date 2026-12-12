import { describe, expect, it } from "vite-plus/test";

import type { AgentDto } from "@/definitions/agent.defn";
import { POOL_IDS } from "@/testModelPools";

import { type AgentRow, nextSort, sortRows, summarize } from "./agentRows";

const row = (
  name: string,
  machine: Partial<AgentRow["machine"]> = {},
  work: AgentRow["work"] = "idle",
): AgentRow => ({
  agent: { id: name, name, poolId: POOL_IDS.medium } as AgentDto,
  poolName: "Medium",
  scopeName: "",
  scopeSlug: "",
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
      row("b", { memoryUsedBytes: 1 }),
      row("c"),
      row("d", { memoryUsedBytes: 5 }),
    ];
    const names = (direction: "asc" | "desc") =>
      sortRows(rows, { key: "memory", direction }, "en").map(
        (item) => item.agent.name,
      );
    expect(names("desc")).toEqual(["d", "b", "a", "c"]);
    expect(names("asc")).toEqual(["b", "d", "a", "c"]);
  });
});

describe("summarize", () => {
  it("counts machines on, their memory, and agents at work", () => {
    expect(
      summarize([
        row("a", { state: "on", memoryUsedBytes: 1, memoryTotalBytes: 4 }),
        row("b", { state: "starting" }, "working"),
        row("c"),
      ]),
    ).toEqual({
      agents: 3,
      machinesOn: 1,
      memoryUsedBytes: 1,
      memoryTotalBytes: 4,
      working: 1,
    });
  });
});
