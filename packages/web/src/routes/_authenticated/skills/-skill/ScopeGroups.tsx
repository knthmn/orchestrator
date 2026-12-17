import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import { Section } from "@/components/page/Section";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type { ScopeDto } from "@/definitions/scope.defn";
import { sortedScopes } from "@/lib/scopes";

import type { SkillEntry } from "./skillList";
import { SkillUpdated } from "./SkillUpdated";
import { useSkillProblemText } from "./useSkillProblemText";

export function ScopeGroups({
  entries,
  scopes,
}: {
  entries: SkillEntry[];
  scopes: ScopeDto[];
}) {
  return sortedScopes(scopes)
    .map((scope) => ({
      scope,
      entries: entries.filter((entry) => entry.scope.id === scope.id),
    }))
    .filter((group) => group.entries.length > 0)
    .map(({ scope, entries: own }) => (
      <Section
        key={scope.id}
        title={<ScopeLink scope={scope} />}
        count={own.length}
      >
        <ul className="divide-y border-y">
          {own.map((entry) => (
            <SkillItem key={entry.key} entry={entry} />
          ))}
        </ul>
      </Section>
    ));
}

function SkillItem({ entry }: { entry: SkillEntry }) {
  const { problem } = useSkillProblemText();
  const { skill } = entry;
  const enabled = entry.scope.id !== skill.scope.id;
  return (
    <li className="space-y-1 py-3">
      <Link
        to="/skills/$scope/$name"
        params={{ scope: skill.scope.slug, name: skill.name }}
        className="block space-y-1 rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium break-words">{skill.name}</span>
          {skill.publishedAt === null ? null : <GlobalLabel />}
        </span>
        {skill.description === "" ? null : (
          <span className="block text-sm break-words">{skill.description}</span>
        )}
      </Link>
      {skill.problems.map((code) => (
        <span key={code} className="block text-sm text-destructive">
          {problem(code)}
        </span>
      ))}
      <span className="flex flex-wrap items-baseline gap-x-3 text-xs text-muted-foreground">
        {enabled ? (
          <span className="inline-flex items-baseline gap-x-1">
            <Trans>
              From <ScopeLink scope={skill.scope} />
            </Trans>
          </span>
        ) : skill.publishedAt === null ? null : (
          <UsedBy entry={entry} />
        )}
        <SkillUpdated skill={skill} />
      </span>
    </li>
  );
}

export function GlobalLabel() {
  return (
    <span className="text-xs text-muted-foreground">
      <Trans>Global</Trans>
    </span>
  );
}

function UsedBy({ entry }: { entry: SkillEntry }) {
  const { t } = useLingui();
  const name = entry.skill.name;
  const usedBy = entry.skill.usedBy;
  if (usedBy.length === 0) {
    return (
      <span>
        <Trans>Used by no other scope</Trans>
      </span>
    );
  }
  return (
    <span className="inline-flex">
      <RelatedRecordsSummary
        title={t`Scopes using ${name}`}
        countLabel={<Trans>Used by</Trans>}
        items={usedBy.map((used) => ({
          id: used.scope.id,
          label: used.scope.name,
          link: { to: "/scopes/$scope", params: { scope: used.scope.slug } },
        }))}
      />
    </span>
  );
}
