import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";

import { AgentNameById } from "@/components/agent/AgentName";
import { RelativeTime } from "@/components/ui/relative-time";
import type { SkillAuthor, SkillSummaryDto } from "@/definitions/skill.defn";

export function SkillUpdated({
  skill,
}: {
  skill: Pick<SkillSummaryDto, "updatedAt" | "updatedBy">;
}) {
  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-baseline gap-x-1">
      <Trans>
        Updated <RelativeTime date={skill.updatedAt} />
      </Trans>
      {skill.updatedBy === null ? null : (
        <span className="max-w-full min-w-0">
          <Trans>
            by <Author author={skill.updatedBy} />
          </Trans>
        </span>
      )}
    </span>
  );
}

function Author({ author }: { author: SkillAuthor }) {
  const { t } = useLingui();
  return author.type === "agent" ? (
    <Link
      to="/agents/$agentId"
      params={{ agentId: author.id }}
      className="underline-offset-4 hover:underline"
    >
      <AgentNameById agentId={author.id} />
    </Link>
  ) : (
    author.name.trim() || t`Person`
  );
}
