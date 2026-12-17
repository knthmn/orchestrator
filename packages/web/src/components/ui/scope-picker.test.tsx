import { describe, expect, it } from "vite-plus/test";

import { scopeOptions } from "./scope-picker";

const scopes = [
  { id: "ui", name: "UI Redesign" },
  { id: "ao", name: "Agent Orchestrator" },
  { id: "ai", name: "AI Assistant" },
];

describe("scopeOptions", () => {
  it("lists the scopes flat and sorted by name", () => {
    expect(scopeOptions(scopes)).toEqual([
      { value: "ao", label: "Agent Orchestrator" },
      { value: "ai", label: "AI Assistant" },
      { value: "ui", label: "UI Redesign" },
    ]);
  });

  it("leaves out the excluded scopes", () => {
    expect(scopeOptions(scopes, ["ao"]).map((option) => option.value)).toEqual([
      "ai",
      "ui",
    ]);
  });
});
