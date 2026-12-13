import { Trans, useLingui } from "@lingui/react/macro";

import type { SubagentUsageDto } from "@/definitions/subagent.defn";

const usageLine =
  "flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums";

function UsageFact({
  label,
  value,
  percent = false,
}: {
  label: string;
  value: number | null;
  percent?: boolean;
}) {
  const { i18n, t } = useLingui();
  const exact =
    value === null
      ? t`Unavailable`
      : new Intl.NumberFormat(
          i18n.locale,
          percent ? { style: "percent", maximumSignificantDigits: 15 } : {},
        ).format(value);
  const compact =
    value === null
      ? exact
      : new Intl.NumberFormat(
          i18n.locale,
          percent
            ? { style: "percent", maximumSignificantDigits: 3 }
            : { notation: "compact", maximumSignificantDigits: 3 },
        ).format(value);
  return (
    <div className="inline-flex items-baseline gap-1">
      <dt>{label}</dt>
      <dd
        className="whitespace-nowrap"
        title={compact === exact ? undefined : exact}
      >
        {compact === exact ? (
          exact
        ) : (
          <>
            <span aria-hidden="true">{compact}</span>
            <span className="sr-only">{exact}</span>
          </>
        )}
      </dd>
    </div>
  );
}

function UsageUnavailable() {
  return (
    <span className="text-xs text-muted-foreground">
      <Trans>Token usage unavailable</Trans>
    </span>
  );
}

export function SubagentUsageLine({
  usage,
}: {
  usage: SubagentUsageDto["subagents"][number] | undefined;
}) {
  const { t } = useLingui();
  if (usage === undefined) return <UsageUnavailable />;
  return (
    <dl className={usageLine} aria-label={t`Subagent token usage`}>
      <UsageFact label={t`Input tokens`} value={usage.inputTokens} />
      <UsageFact label={t`Output tokens`} value={usage.outputTokens} />
      <UsageFact label={t`Share of total`} value={usage.share} percent />
    </dl>
  );
}

export function SubagentUsageSummary({
  usage,
}: {
  usage: SubagentUsageDto | undefined;
}) {
  const { t } = useLingui();
  if (usage === undefined) return <UsageUnavailable />;
  const total = usage.parentTotalTokens;
  const subagentTokens = usage.subagents.reduce(
    (sum, row) => sum + row.inputTokens + row.outputTokens,
    0,
  );
  return (
    <dl className={usageLine} aria-label={t`Lifetime token usage`}>
      <UsageFact label={t`Total tokens including subagents`} value={total} />
      <UsageFact
        label={t`Subagent share`}
        value={total === 0 ? null : subagentTokens / total}
        percent
      />
    </dl>
  );
}
