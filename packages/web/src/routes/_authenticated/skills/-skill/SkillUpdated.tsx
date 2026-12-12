import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { RelativeTime } from "@/components/ui/relative-time";
import type { SkillSummaryDto } from "@/definitions/skill.defn";

export function SkillUpdated({ skill }: { skill: SkillSummaryDto }) {
  const { t } = useLingui();
  const authorName = skill.updatedBy?.name.trim() || t`Person`;
  const author =
    skill.updatedBy === null ? undefined : skill.updatedBy.type === "agent" ? (
      <Link
        to="/agents/$agentId"
        params={{ agentId: skill.updatedBy.id }}
        className="underline-offset-4 hover:underline"
      >
        {authorName}
      </Link>
    ) : (
      authorName
    );
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground">
      <RelativeTime date={skill.updatedAt} />
      {author === undefined ? null : (
        <span className="text-muted-foreground">
          <Trans>by {author}</Trans>
        </span>
      )}
    </span>
  );
}
