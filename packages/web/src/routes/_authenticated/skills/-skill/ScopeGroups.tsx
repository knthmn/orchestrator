import { Link } from "@tanstack/react-router";

import { Section } from "@/components/page/Section";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillSummaryDto } from "@/definitions/skill.defn";
import { sortedScopes } from "@/lib/scopes";

import { SkillUpdated } from "./SkillUpdated";
import { useSkillProblemText } from "./useSkillProblemText";

export function ScopeGroups({
  skills,
  scopes,
}: {
  skills: SkillSummaryDto[];
  scopes: ScopeDto[];
}) {
  return sortedScopes(scopes)
    .map((scope) => ({
      scope,
      skills: skills.filter((skill) => skill.scope.id === scope.id),
    }))
    .filter((group) => group.skills.length > 0)
    .map(({ scope, skills: own }) => (
      <Section
        key={scope.id}
        title={<ScopeLink scope={scope} />}
        count={own.length}
      >
        <ul className="divide-y border-y">
          {own.map((skill) => (
            <SkillItem key={skill.id} skill={skill} />
          ))}
        </ul>
      </Section>
    ));
}

function SkillItem({ skill }: { skill: SkillSummaryDto }) {
  const { problem } = useSkillProblemText();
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
      {skill.problems.map((code) => (
        <span key={code} className="block text-sm text-destructive">
          {problem(code)}
        </span>
      ))}
      <SkillUpdated skill={skill} />
    </li>
  );
}
