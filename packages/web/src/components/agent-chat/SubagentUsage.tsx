import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { SubagentUsageDto } from "@/definitions/subagent.defn";

function useTokenFormats() {
  const { i18n } = useLingui();
  const exact = new Intl.NumberFormat(i18n.locale);
  const compact = new Intl.NumberFormat(i18n.locale, {
    notation: "compact",
    maximumSignificantDigits: 3,
  });
  return {
    exact: (value: number) => exact.format(value),
    compact: (value: number) => compact.format(value),
  };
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
  const format = useTokenFormats();
  if (usage === undefined) return <UsageUnavailable />;
  const input = format.exact(usage.inputTokens);
  const output = format.exact(usage.outputTokens);
  const label = t`Input ${input} tokens, output ${output} tokens`;
  return (
    <Tooltip>
      <TooltipTrigger className="inline-flex cursor-default items-center gap-2 rounded-sm text-xs text-muted-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span aria-hidden="true" className="inline-flex items-center">
          <ArrowUpIcon className="size-3" />
          {format.compact(usage.inputTokens)}
        </span>
        <span aria-hidden="true" className="inline-flex items-center">
          <ArrowDownIcon className="size-3" />
          {format.compact(usage.outputTokens)}
        </span>
        <span className="sr-only">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function SubagentUsageSummary({
  usage,
}: {
  usage: SubagentUsageDto | undefined;
}) {
  const format = useTokenFormats();
  if (usage === undefined) return <UsageUnavailable />;
  const total = format.compact(usage.parentTotalTokens);
  const subagentTokens = format.compact(
    usage.subagents.reduce(
      (sum, row) => sum + row.inputTokens + row.outputTokens,
      0,
    ),
  );
  const exactTotal = format.exact(usage.parentTotalTokens);
  return (
    <p
      className="text-xs text-muted-foreground tabular-nums"
      title={exactTotal}
    >
      <Trans>
        {total} tokens in total, {subagentTokens} by subagents
      </Trans>
    </p>
  );
}
