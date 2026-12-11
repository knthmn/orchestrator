import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";

export function skillScopeIds(scopes: ScopeDto[], slug: string | undefined) {
  if (slug === undefined) return new Set(scopes.map((scope) => scope.id));
  const selected = scopes.find((scope) => scope.slug === slug);
  if (selected === undefined) return new Set<string>();
  const children = new Map<string, string[]>();
  for (const scope of scopes) {
    if (scope.parentId === null) continue;
    const list = children.get(scope.parentId) ?? [];
    list.push(scope.id);
    children.set(scope.parentId, list);
  }
  const ids = new Set([selected.id]);
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child);
  }
  return ids;
}

export function filterSkills(
  skills: SkillSummaryDto[],
  ids: Set<string>,
  query: string,
) {
  const needle = query.trim().toLocaleLowerCase();
  return skills.filter(
    (skill) =>
      ids.has(skill.scope.id) &&
      `${skill.name}\n${skill.description}`
        .toLocaleLowerCase()
        .includes(needle),
  );
}
