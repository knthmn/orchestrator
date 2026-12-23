import type { ListSort } from "@/components/page/listSearch";
import type { SkillSummaryDto } from "@/definitions/skill.defn";

export const skillSortKeys = ["name", "scope", "updated"] as const;
export type SkillSortKey = (typeof skillSortKeys)[number];

export function filterSkills(
  skills: readonly SkillSummaryDto[],
  {
    ids,
    query,
    globalOnly,
  }: {
    ids: ReadonlySet<string> | undefined;
    query: string;
    globalOnly: boolean;
  },
): SkillSummaryDto[] {
  const needle = query.trim().toLocaleLowerCase();
  return skills.filter(
    (skill) =>
      (!globalOnly || skill.publishedAt !== null) &&
      (ids === undefined ||
        ids.has(skill.scope.id) ||
        skill.usedBy.some((used) => ids.has(used.scope.id))) &&
      `${skill.name}\n${skill.description}`
        .toLocaleLowerCase()
        .includes(needle),
  );
}

export function sortSkills(
  skills: readonly SkillSummaryDto[],
  sort: ListSort<SkillSortKey>,
): SkillSummaryDto[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const byName = (a: SkillSummaryDto, b: SkillSummaryDto) =>
    a.name.localeCompare(b.name);
  const byScope = (a: SkillSummaryDto, b: SkillSummaryDto) =>
    a.scope.name.localeCompare(b.scope.name);
  const compare = {
    name: byName,
    scope: byScope,
    updated: (a: SkillSummaryDto, b: SkillSummaryDto) =>
      a.updatedAt.getTime() - b.updatedAt.getTime(),
  }[sort.key];
  return skills.toSorted(
    (a, b) =>
      sign * compare(a, b) ||
      byName(a, b) ||
      byScope(a, b) ||
      a.id.localeCompare(b.id),
  );
}

export function summarizeUsedBy(
  usedBy: SkillSummaryDto["usedBy"],
  ids: ReadonlySet<string> | undefined,
): { names: string[]; more: number } {
  const matches = usedBy.filter((used) => ids?.has(used.scope.id) ?? false);
  const named = matches.length === 0 ? usedBy.slice(0, 1) : matches.slice(0, 2);
  return {
    names: named.map((used) => used.scope.name),
    more: usedBy.length - named.length,
  };
}
