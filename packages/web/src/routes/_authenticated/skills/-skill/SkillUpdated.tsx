import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { RelativeTime } from "@/components/ui/relative-time";
import type { SkillAuthor, SkillSummaryDto } from "@/definitions/skill.defn";

export function SkillUpdated({ skill }: { skill: SkillSummaryDto }) {
  return <TimeAndAuthor at={skill.updatedAt} by={skill.updatedBy} />;
}

export function TimeAndAuthor({
  at,
  by,
}: {
  at: Date;
  by: SkillAuthor | null;
}) {
  const { t } = useLingui();
  const authorName = by?.name.trim() || t`Person`;
  const author =
    by === null ? undefined : by.type === "agent" ? (
      <Link
        to="/agents/$agentId"
        params={{ agentId: by.id }}
        className="underline-offset-4 hover:underline"
      >
        {authorName}
      </Link>
    ) : (
      authorName
    );
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1 text-xs text-muted-foreground">
      <RelativeTime date={at} />
      {author === undefined ? null : (
        <span className="text-muted-foreground">
          <Trans>by {author}</Trans>
        </span>
      )}
    </span>
  );
}
