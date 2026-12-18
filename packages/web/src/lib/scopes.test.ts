import { describe, expect, it } from "vite-plus/test";

import { scopeFilterIds, sortedScopes } from "./scopes";

const scopes = [
  { id: "2", slug: "web", name: "Web" },
  { id: "1", slug: "api", name: "API" },
  { id: "3", slug: "ops", name: "Ops" },
];

describe("sortedScopes", () => {
  it("orders scopes by name", () => {
    expect(sortedScopes(scopes).map((scope) => scope.slug)).toEqual([
      "api",
      "ops",
      "web",
    ]);
  });
});

describe("scopeFilterIds", () => {
  it("returns the ids of the given slugs only", () => {
    expect(scopeFilterIds(scopes, ["web", "missing"])).toEqual(new Set(["2"]));
  });

  it("returns undefined without slugs", () => {
    expect(scopeFilterIds(scopes, [])).toBeUndefined();
    expect(scopeFilterIds(scopes, undefined)).toBeUndefined();
  });
});
