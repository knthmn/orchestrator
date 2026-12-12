import { describe, expect, it } from "vite-plus/test";

import { scopeOptions } from "./scope-picker";

const scopes = [
  { id: "org", parentId: null, name: "Organization" },
  { id: "ao", parentId: "org", name: "Agent Orchestrator" },
  { id: "ui", parentId: "ao", name: "UI Redesign" },
  { id: "ai", parentId: "org", name: "AI Assistant" },
];

describe("scopeOptions", () => {
  it("excludes an option without dropping descendants or their parent path", () => {
    const options = scopeOptions(scopes, ["ao"]);
    expect(options.map((option) => option.value)).toEqual(["org", "ui", "ai"]);
    expect(options.find((option) => option.value === "ui")?.description).toBe(
      "Organization / Agent Orchestrator",
    );
  });

  it("orders the tree with depth and the parent path", () => {
    expect(
      scopeOptions(scopes).map(({ label, description, indent }) => [
        label,
        description,
        indent,
      ]),
    ).toEqual([
      ["Organization", undefined, 0],
      ["Agent Orchestrator", "Organization", 1],
      ["UI Redesign", "Organization / Agent Orchestrator", 2],
      ["AI Assistant", "Organization", 1],
    ]);
  });
});
