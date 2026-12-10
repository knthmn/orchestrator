import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillScope, SkillSummaryDto } from "@/definitions/skill.defn";
import { ancestorIds, scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

import { SkillUpdated } from "./SkillUpdated";
import { useSkillProblemText } from "./useSkillProblemText";

export function ScopeGroups({
  skills,
  allSkills = skills,
  scopes,
}: {
  skills: SkillSummaryDto[];
  allSkills?: SkillSummaryDto[];
  scopes: ScopeDto[];
}) {
  const groups = scopeTree(scopes)
    .map((node) => ({
      node,
      skills: skills.filter((skill) => skill.scope.id === node.scope.id),
    }))
    .filter((group) => group.skills.length > 0);
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
  const overridden = (skill: SkillSummaryDto): SkillScope | undefined => {
    const above = ancestorIds(scopes, skill.scope.id).slice(1);
    const id = above.find((scopeId) =>
      allSkills.some(
        (other) => other.scope.id === scopeId && other.name === skill.name,
      ),
    );
    const scope = id === undefined ? undefined : byId.get(id);
    return scope === undefined
      ? undefined
      : { id: scope.id, slug: scope.slug, name: scope.name };
  };
  return groups.map(({ node, skills: own }) => {
    const label = scopeOptionLabel({ ...node, depth: 0 });
    return (
      <section key={node.scope.id} className="space-y-2">
        <h2 className="text-sm font-medium">
          <Link
            to="/scopes/$scope"
            params={{ scope: node.scope.slug }}
            className="underline-offset-4 hover:underline"
          >
            {label}
          </Link>
        </h2>
        <ul className="divide-y rounded-md border">
          {own.map((skill) => (
            <SkillItem
              key={skill.id}
              skill={skill}
              overrides={overridden(skill)}
            />
          ))}
        </ul>
      </section>
    );
  });
}

function SkillItem({
  skill,
  overrides,
}: {
  skill: SkillSummaryDto;
  overrides: SkillScope | undefined;
}) {
  const { problem } = useSkillProblemText();
  const overriddenName = overrides?.name ?? "";
  return (
    <li>
      <Link
        to="/skills/$scope/$name"
        params={{ scope: skill.scope.slug, name: skill.name }}
        className="block space-y-1 px-4 py-3 hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
      >
        <span className="font-medium break-words">{skill.name}</span>
        {skill.description === "" ? null : (
          <span className="block text-sm break-words">{skill.description}</span>
        )}
        {overrides === undefined ? null : (
          <span className="block text-sm text-muted-foreground">
            <Trans>
              Overrides the skill of {overriddenName} for this scope and the
              scopes below it.
            </Trans>
          </span>
        )}
        {skill.problems.map((code) => (
          <span key={code} className="block text-sm text-destructive">
            {problem(code)}
          </span>
        ))}
        <SkillUpdated skill={skill} />
      </Link>
    </li>
  );
}
