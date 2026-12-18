import { Trans, useLingui } from "@lingui/react/macro";
import { ArrowUpRightIcon } from "lucide-react";

import { InfoHint } from "@/components/ui/info-hint";

import type { PlanForecast } from "./planForecast";

export function usePercent() {
  const { i18n } = useLingui();
  const format = new Intl.NumberFormat(i18n.locale, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  return (value: number) => format.format(value);
}

export function PlanFaster({ forecast }: { forecast: PlanForecast }) {
  const { t } = useLingui();
  if (forecast.state === "idle" || !forecast.faster) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
      <ArrowUpRightIcon aria-hidden className="size-3.5" />
      <Trans>Faster in the last hour</Trans>
      <InfoHint label={t`Faster in the last hour`}>
        <Trans>
          Use in the last hour ran at least 1.4 times the average rate of this
          window so far. The forecast uses the faster rate when it runs out
          sooner.
        </Trans>
      </InfoHint>
    </span>
  );
}
