import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@/lib/orpc", () => ({ client: {}, orpc: {} }));

const { Route: SkillRoute } = await import("../$scope/$name");
const { Route: SkillsRoute } = await import("../index");

type Validator = { parse: (search: unknown) => unknown };

describe("skill routes", () => {
  it("reads the tab and the file from a link", () => {
    const search = SkillRoute.options.validateSearch as unknown as Validator;
    expect(search.parse({ tab: "scopes", file: "docs/a.md" })).toEqual({
      tab: "scopes",
      file: "docs/a.md",
    });
    expect(search.parse({ tab: "other", file: 1 })).toEqual({});
  });

  it("reads one or several scopes from a link", () => {
    const search = SkillsRoute.options.validateSearch as unknown as Validator;
    expect(search.parse({ scope: "web" })).toMatchObject({ scope: ["web"] });
    expect(
      search.parse({ scope: ["web", "billing"], global: true }),
    ).toMatchObject({ scope: ["web", "billing"], global: true });
  });
});
