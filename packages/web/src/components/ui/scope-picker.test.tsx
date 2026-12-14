import { describe, expect, it } from "vite-plus/test";

import { scopeOptions } from "./scope-picker";

const scopes = [
  { id: "org", parentId: null, name: "Organization" },
  { id: "ao", parentId: "org", name: "Agent Orchestrator" },
  { id: "ui", parentId: "ao", name: "UI Redesign" },
  { id: "ai", parentId: "org", name: "AI Assistant" },
];

describe("scopeOptions", () => {
  it("orders the tree with each parent and the ancestor names as keywords", () => {
    expect(
      scopeOptions(scopes).map(({ label, parent, keywords, description }) => [
        label,
        parent,
        keywords,
        description,
      ]),
    ).toEqual([
      ["Organization", undefined, "", undefined],
      ["Agent Orchestrator", "org", "Organization", undefined],
      ["UI Redesign", "ao", "Organization Agent Orchestrator", undefined],
      ["AI Assistant", "org", "Organization", undefined],
    ]);
  });

  it("attaches the children of an excluded scope to its nearest kept ancestor", () => {
    const options = scopeOptions(scopes, ["ao"]);
    expect(options.map((option) => option.value)).toEqual(["org", "ui", "ai"]);
    expect(options.find((option) => option.value === "ui")?.parent).toBe("org");
  });
});
