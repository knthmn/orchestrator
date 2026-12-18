import type { SkillScope, SkillSummaryDto } from "@/definitions/skill.defn";

export type SkillEntry = {
  key: string;
  scope: SkillScope;
  skill: SkillSummaryDto;
};

export function skillEntries(
  skills: SkillSummaryDto[],
  { globalOnly }: { globalOnly: boolean },
): SkillEntry[] {
  return skills.flatMap((skill) => {
    if (globalOnly) {
      return skill.publishedAt === null
        ? []
        : [{ key: skill.id, scope: skill.scope, skill }];
    }
    return [
      { key: skill.id, scope: skill.scope, skill },
      ...skill.usedBy.map((used) => ({
        key: `${skill.id}/${used.scope.id}`,
        scope: used.scope,
        skill,
      })),
    ];
  });
}

export function filterSkills(
  entries: SkillEntry[],
  ids: ReadonlySet<string> | undefined,
  query: string,
) {
  const needle = query.trim().toLocaleLowerCase();
  return entries.filter(
    (entry) =>
      (ids === undefined || ids.has(entry.scope.id)) &&
      `${entry.skill.name}\n${entry.skill.description}`
        .toLocaleLowerCase()
        .includes(needle),
  );
}
