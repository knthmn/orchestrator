import { describe, expect, it } from "vite-plus/test";

import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";
import { scopeFilterIds } from "@/lib/scopes";

import { filterSkills } from "./skillList";

const scope = (id: string, name: string): ScopeDto => ({
  id,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const ROOT = "00000000-0000-4000-8000-000000000001";
const WEB = "00000000-0000-4000-8000-000000000002";
const EMPTY = "00000000-0000-4000-8000-000000000003";
const scopes = [
  scope(ROOT, "General"),
  scope(WEB, "Web"),
  scope(EMPTY, "Empty"),
];

const skill = (
  id: string,
  scopeDto: ScopeDto,
  name: string,
): SkillSummaryDto => ({
  id,
  scope: {
    id: scopeDto.id,
    slug: scopeDto.slug,
    name: scopeDto.name,
    color: scopeDto.color,
  },
  name,
  description: `About ${name}.`,
  problems: [],
  updatedAt: new Date(0),
  updatedBy: null,
});

describe("skill list", () => {
  it("keeps only the chosen scopes and treats unknown scope as empty", () => {
    expect([...(scopeFilterIds(scopes, ["general"]) ?? [])]).toEqual([ROOT]);
    expect([...(scopeFilterIds(scopes, ["web"]) ?? [])]).toEqual([WEB]);
    expect([...(scopeFilterIds(scopes, ["web", "empty"]) ?? [])]).toEqual([
      WEB,
      EMPTY,
    ]);
    expect([...(scopeFilterIds(scopes, ["missing"]) ?? [])]).toEqual([]);
    expect(scopeFilterIds(scopes, [])).toBeUndefined();
  });
  it("searches both name and description without case or surrounding whitespace", () => {
    const [root, web] = scopes as [ScopeDto, ScopeDto];
    const rows = [skill("a", root, "deploy"), skill("b", web, "lint")];
    const ids = scopeFilterIds(scopes, undefined);
    expect(filterSkills(rows, ids, " DEPLOY ").map((row) => row.id)).toEqual([
      "a",
    ]);
    expect(filterSkills(rows, ids, "About lint").map((row) => row.id)).toEqual([
      "b",
    ]);
    expect(
      filterSkills(rows, scopeFilterIds(scopes, ["web"]), "deploy"),
    ).toEqual([]);
  });
});
