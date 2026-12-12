import { describe, expect, it } from "vite-plus/test";

import type { ScopeDto } from "@/definitions/scope.defn";
import { scopeTree } from "@/lib/scopeTree";

import { filterTree, layered, managersOf, scopePath } from "./scopeDetails";

const scope = (
  id: string,
  parentId: string | null,
  name: string,
): ScopeDto => ({
  id,
  parentId,
  slug: id,
  name,
  instructions: "",
  color: "gray",
  defaultAgentId: null,
  createdAt: new Date(0),
});

const scopes = [
  scope("root", null, "Organization"),
  scope("team", "root", "Team"),
  scope("web", "team", "Web"),
  scope("ops", "root", "Ops"),
];

type Item = { owner: string; key: string };
const item = (owner: string, key: string): Item => ({ owner, key });

describe("layered", () => {
  const items = [
    item("web", "token"),
    item("root", "token"),
    item("root", "github"),
    item("team", "npm"),
    item("ops", "aws"),
  ];
  const layers = layered(
    scopes,
    "web",
    items,
    (entry) => entry.owner,
    (entry) => entry.key,
  );

  it("splits own items from inherited ones, nearest scope first, and leaves out other branches", () => {
    expect(layers.own).toEqual([item("web", "token")]);
    expect(
      layers.inherited.map((group) => [
        group.scope.id,
        group.items.map((entry) => entry.key),
      ]),
    ).toEqual([
      ["team", ["npm"]],
      ["root", ["github", "token"]],
    ]);
  });

  it("marks what overrides an item above and what is overridden", () => {
    expect(layers.overrides(item("web", "token"))?.id).toBe("root");
    expect(layers.overrides(item("root", "github"))).toBeUndefined();
    expect(layers.overridden(item("root", "token"))).toBe(true);
    expect(layers.overridden(item("web", "token"))).toBe(false);
    expect(layers.overridden(item("team", "npm"))).toBe(false);
  });
});

describe("managersOf", () => {
  it("lists managing agents of the scope and the scopes above, nearest first", () => {
    const agent = (id: string, scopeId: string, managesScope = true) => ({
      id,
      scopeId,
      managesScope,
      archivedAt: null as Date | null,
    });
    const archived = { ...agent("old", "team"), archivedAt: new Date(0) };
    const managers = managersOf(scopes, "web", [
      agent("lead", "root"),
      agent("pm", "team"),
      agent("dev", "web", false),
      agent("ops", "ops"),
      archived,
    ]);
    expect(managers.map((entry) => entry.id)).toEqual(["pm", "lead"]);
  });
});

describe("filterTree", () => {
  it("keeps matches and the scopes above them", () => {
    const nodes = filterTree(scopeTree(scopes), " WE ");
    expect(nodes.map((node) => node.scope.id)).toEqual(["root", "team", "web"]);
  });

  it("matches slugs and returns everything for an empty filter", () => {
    expect(
      filterTree(scopeTree(scopes), "ops").map((node) => node.scope.id),
    ).toEqual(["root", "ops"]);
    expect(filterTree(scopeTree(scopes), "")).toHaveLength(4);
  });
});

describe("scopePath", () => {
  it("lists the scopes above, from the root", () => {
    expect(scopePath(scopes, "web").map((entry) => entry.id)).toEqual([
      "root",
      "team",
    ]);
    expect(scopePath(scopes, "root")).toEqual([]);
  });
});
