import { describe, expect, it } from "vite-plus/test";

import { scopeOptions } from "./scope-picker";

const scopes = [
  { id: "org", parentId: null, name: "Organization" },
  { id: "ao", parentId: "org", name: "Agent Orchestrator" },
  { id: "ui", parentId: "ao", name: "UI Redesign" },
  { id: "ai", parentId: "org", name: "AI Assistant" },
];

describe("scopeOptions", () => {
  it("orders the tree with each parent and the ancestor names as keywords and context", () => {
    expect(
      scopeOptions(scopes).map(({ label, parent, keywords, context }) => [
        label,
        parent,
        keywords,
        context,
      ]),
    ).toEqual([
      ["Organization", undefined, "", undefined],
      ["Agent Orchestrator", "org", "Organization", "Organization"],
      [
        "UI Redesign",
        "ao",
        "Organization Agent Orchestrator",
        "Organization / Agent Orchestrator",
      ],
      ["AI Assistant", "org", "Organization", "Organization"],
    ]);
  });

  it("attaches the children of an excluded scope to its nearest kept ancestor", () => {
    const options = scopeOptions(scopes, ["ao"]);
    expect(options.map((option) => option.value)).toEqual(["org", "ui", "ai"]);
    expect(options.find((option) => option.value === "ui")?.parent).toBe("org");
  });
});
