import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import { Section } from "@/components/page/Section";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillScope, SkillSummaryDto } from "@/definitions/skill.defn";
import { ancestorIds, scopeTree } from "@/lib/scopeTree";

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
      : {
          id: scope.id,
          slug: scope.slug,
          name: scope.name,
          color: scope.color,
        };
  };
  return groups.map(({ node, skills: own }) => {
    return (
      <Section
        key={node.scope.id}
        title={<ScopeLink scope={node.scope} />}
        count={own.length}
      >
        <ul className="divide-y border-y">
          {own.map((skill) => (
            <SkillItem
              key={skill.id}
              skill={skill}
              overrides={overridden(skill)}
              overriddenIn={allSkills
                .filter(
                  (other) =>
                    other.id !== skill.id &&
                    other.name === skill.name &&
                    ancestorIds(scopes, other.scope.id)
                      .slice(1)
                      .includes(skill.scope.id),
                )
                .map((other) => other.scope)}
            />
          ))}
        </ul>
      </Section>
    );
  });
}

function SkillItem({
  skill,
  overrides,
  overriddenIn,
}: {
  skill: SkillSummaryDto;
  overrides: SkillScope | undefined;
  overriddenIn: SkillScope[];
}) {
  const { problem } = useSkillProblemText();
  const { t } = useLingui();
  const name = skill.name;
  return (
    <li className="space-y-1 py-3">
      <Link
        to="/skills/$scope/$name"
        params={{ scope: skill.scope.slug, name: skill.name }}
        className="block space-y-1 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="font-medium break-words">{skill.name}</span>
        {skill.description === "" ? null : (
          <span className="block text-sm break-words">{skill.description}</span>
        )}
      </Link>
      {overrides === undefined ? null : (
        <span className="block text-sm text-muted-foreground">
          <Trans>
            Overrides <ScopeLink scope={overrides} />
          </Trans>
        </span>
      )}
      {overriddenIn.length === 0 ? null : (
        <div className="flex flex-wrap gap-x-1 text-xs text-muted-foreground">
          <span>
            <Trans>Overridden in</Trans>
          </span>
          <RelatedRecordsSummary
            title={t`Scopes overriding ${name}`}
            items={overriddenIn.map((scope) => ({
              id: scope.id,
              label: scope.name,
              link: { to: "/scopes/$scope", params: { scope: scope.slug } },
            }))}
          />
        </div>
      )}
      {skill.problems.map((code) => (
        <span key={code} className="block text-sm text-destructive">
          {problem(code)}
        </span>
      ))}
      <SkillUpdated skill={skill} />
    </li>
  );
}
