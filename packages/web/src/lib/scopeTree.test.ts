import { describe, expect, it } from "vite-plus/test";

import { scopeOptionLabel, scopeTree } from "./scopeTree";

const scope = (id: string, parentId: string | null, name: string) => ({
  id,
  parentId,
  name,
  slug: id,
  color: "gray" as const,
  instructions: "",
  defaultAgentId: null,
  createdAt: new Date(0),
});

describe("scopeTree", () => {
  it("orders scopes depth first, siblings by name", () => {
    const nodes = scopeTree([
      scope("web", "team", "Web"),
      scope("team", "root", "Team"),
      scope("root", null, "Organization"),
      scope("api", "team", "API"),
      scope("ops", "root", "Ops"),
    ]);

    expect(nodes.map((node) => [node.scope.id, node.depth])).toEqual([
      ["root", 0],
      ["ops", 1],
      ["team", 1],
      ["api", 2],
      ["web", 2],
    ]);
    expect(nodes.map(scopeOptionLabel).slice(2, 4)).toEqual([
      "\u00a0\u00a0Team",
      "\u00a0\u00a0\u00a0\u00a0Team / API",
    ]);
  });
});
