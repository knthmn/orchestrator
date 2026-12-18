import { describe, expect, it } from "vite-plus/test";

import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";
import { scopeFilterIds } from "@/lib/scopes";

import { filterSkills, skillEntries } from "./skillList";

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

describe("skill list", () => {
  it("lists a global skill under its owner and each scope that uses it", () => {
    const rows = [
      skill("a", release, "checklist", [web, billing]),
      skill("b", web, "lint"),
    ];
    expect(
      skillEntries(rows, { globalOnly: false }).map((entry) => [
        entry.skill.name,
        entry.scope.name,
      ]),
    ).toEqual([
      ["checklist", "Release"],
      ["checklist", "Web"],
      ["checklist", "Billing"],
      ["lint", "Web"],
    ]);
    expect(
      skillEntries(rows, { globalOnly: true }).map((entry) => entry.key),
    ).toEqual(["a"]);
  });

  it("searches name and description and filters by scope", () => {
    const entries = skillEntries(
      [skill("a", release, "deploy", [web]), skill("b", web, "lint")],
      { globalOnly: false },
    );
    expect(
      filterSkills(entries, undefined, " DEPLOY ").map((entry) => entry.key),
    ).toEqual(["a", `a/${WEB}`]);
    expect(
      filterSkills(entries, scopeFilterIds(scopes, ["web"]), "").map(
        (entry) => entry.key,
      ),
    ).toEqual([`a/${WEB}`, "b"]);
    expect(
      filterSkills(entries, scopeFilterIds(scopes, ["billing"]), ""),
    ).toEqual([]);
  });
});
