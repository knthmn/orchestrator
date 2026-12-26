import { describe, expect, it } from "vite-plus/test";

import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";
import { scopeFilterIds } from "@/lib/scopes";

import { filterSkills, sortSkills, summarizeUsedBy } from "./skillList";

const scope = (id: string, name: string): ScopeDto => ({
  id,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const RELEASE = "00000000-0000-4000-8000-000000000001";
const WEB = "00000000-0000-4000-8000-000000000002";
const BILLING = "00000000-0000-4000-8000-000000000003";
const release = scope(RELEASE, "Release");
const web = scope(WEB, "Web");
const billing = scope(BILLING, "Billing");
const scopes = [release, web, billing];

const skillScope = (s: ScopeDto) => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
  color: s.color,
});

const skill = (
  id: string,
  owner: ScopeDto,
  name: string,
  usedBy: ScopeDto[] | null = null,
): SkillSummaryDto => ({
  id,
  scope: skillScope(owner),
  name,
  description: `About ${name}.`,
  problems: [],
  updatedAt: new Date(0),
  updatedBy: null,
  publishedAt: usedBy === null ? null : new Date(0),
  usedBy: (usedBy ?? []).map((used) => ({
    scope: skillScope(used),
    enabledAt: new Date(0),
    enabledBy: null,
  })),
});

const names = (skills: SkillSummaryDto[]) =>
  skills.map((item) => `${item.name}@${item.scope.name}`);

describe("filterSkills", () => {
  const rows = [
    skill("a", release, "deploy", [web, billing]),
    skill("b", web, "lint"),
    skill("c", billing, "deploy"),
  ];
  const filter = (
    options: Partial<Parameters<typeof filterSkills>[1]>,
  ): string[] =>
    names(
      filterSkills(rows, {
        ids: undefined,
        query: "",
        globalOnly: false,
        ...options,
      }),
    );

  it("lists a skill once for the scopes that own or use it", () => {
    expect(filter({ ids: scopeFilterIds(scopes, ["web"]) })).toEqual([
      "deploy@Release",
      "lint@Web",
    ]);
    expect(filter({ ids: scopeFilterIds(scopes, ["web", "billing"]) })).toEqual(
      ["deploy@Release", "lint@Web", "deploy@Billing"],
    );
  });

  it("combines the scope filter, the search and Global", () => {
    expect(filter({ query: " DEPLOY " })).toEqual([
      "deploy@Release",
      "deploy@Billing",
    ]);
    expect(filter({ globalOnly: true })).toEqual(["deploy@Release"]);
    expect(
      filter({
        ids: scopeFilterIds(scopes, ["billing"]),
        query: "deploy",
        globalOnly: true,
      }),
    ).toEqual(["deploy@Release"]);
  });
});

describe("sortSkills", () => {
  const rows = [
    { ...skill("a", web, "lint"), updatedAt: new Date(1) },
    { ...skill("b", web, "deploy"), updatedAt: new Date(3) },
    { ...skill("c", billing, "deploy"), updatedAt: new Date(2) },
  ];

  it("sorts by each column and breaks ties by name and owner", () => {
    expect(names(sortSkills(rows, { key: "name", direction: "asc" }))).toEqual([
      "deploy@Billing",
      "deploy@Web",
      "lint@Web",
    ]);
    expect(
      names(sortSkills(rows, { key: "scope", direction: "desc" })),
    ).toEqual(["deploy@Web", "lint@Web", "deploy@Billing"]);
    expect(
      names(sortSkills(rows, { key: "updated", direction: "desc" })),
    ).toEqual(["deploy@Web", "deploy@Billing", "lint@Web"]);
  });
});

describe("summarizeUsedBy", () => {
  const { usedBy } = skill("a", release, "deploy", [web, billing, release]);

  it("names the filtered scopes first and counts the rest", () => {
    expect(summarizeUsedBy(usedBy, undefined)).toEqual({
      names: ["Web"],
      more: 2,
    });
    expect(
      summarizeUsedBy(usedBy, scopeFilterIds(scopes, ["billing", "release"])),
    ).toEqual({ names: ["Billing", "Release"], more: 1 });
  });
});
