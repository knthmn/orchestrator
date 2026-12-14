import type { SkillSummaryDto } from "@/definitions/skill.defn";

export function filterSkills(
  skills: SkillSummaryDto[],
  ids: ReadonlySet<string> | undefined,
  query: string,
) {
  const needle = query.trim().toLocaleLowerCase();
  return skills.filter(
    (skill) =>
      (ids === undefined || ids.has(skill.scope.id)) &&
      `${skill.name}\n${skill.description}`
        .toLocaleLowerCase()
        .includes(needle),
  );
}
