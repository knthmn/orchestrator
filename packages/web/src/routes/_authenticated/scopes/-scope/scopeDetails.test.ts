import { describe, expect, it } from "vite-plus/test";

import type { ScopeDto } from "@/definitions/scope.defn";

import { filterScopes, managersOf } from "./scopeDetails";

const scope = (id: string, name: string): ScopeDto => ({
  id,
  slug: id,
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const agent = (
  name: string,
  scopeId: string,
  managesScope: boolean,
  archivedAt: Date | null = null,
) => ({ name, scopeId, managesScope, archivedAt });

describe("managersOf", () => {
  it("lists the active managers of the scope only, by name", () => {
    const agents = [
      agent("Zed", "web", true),
      agent("Ann", "web", true),
      agent("Bob", "web", false),
      agent("Cy", "api", true),
      agent("Dee", "web", true, new Date(0)),
    ];
    expect(managersOf("web", agents).map((item) => item.name)).toEqual([
      "Ann",
      "Zed",
    ]);
  });
});

describe("filterScopes", () => {
  const scopes = [scope("web", "Web App"), scope("api", "API")];

  it("sorts by name without a query", () => {
    expect(filterScopes(scopes, " ").map((item) => item.id)).toEqual([
      "api",
      "web",
    ]);
  });

  it("matches the name or the slug", () => {
    expect(filterScopes(scopes, "app").map((item) => item.id)).toEqual(["web"]);
    expect(filterScopes(scopes, "API").map((item) => item.id)).toEqual(["api"]);
  });
});
