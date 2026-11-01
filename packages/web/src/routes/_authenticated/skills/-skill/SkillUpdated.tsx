import { useLingui } from "@lingui/react/macro";

import type { SkillSummaryDto } from "@/definitions/skill.defn";

export function SkillUpdated({ skill }: { skill: SkillSummaryDto }) {
  const { t, i18n } = useLingui();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(skill.updatedAt);
  const author = skill.updatedBy?.name ?? "";
  return (
    <span className="block text-xs text-muted-foreground">
      {skill.updatedBy === null
        ? t`Updated ${time}`
        : skill.updatedBy.type === "agent"
          ? t`Updated ${time} by the agent ${author}`
          : t`Updated ${time} by ${author}`}
    </span>
  );
}
