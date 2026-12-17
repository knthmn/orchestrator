import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { TriangleAlertIcon } from "lucide-react";

import {
  median,
  planForecast,
  planVerdict,
} from "@/components/monitoring/planForecast";
import {
  PlanFaster,
  PlanNowBar,
  PlanStatus,
  usePercent,
} from "@/components/monitoring/PlanQuota";
import { useQuotaWindowLabel } from "@/components/monitoring/quotaWindowLabel";
import {
  EmptyState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  isWeeklyWindow,
  PLAN_SHORT_PAST_DAYS,
  PLAN_WEEKLY_PAST,
  type PlanDto,
  type PlanWindowDto,
} from "@/definitions/monitoring.defn";
import { orpc } from "@/lib/orpc";

const SHORT_PAST_MS = PLAN_SHORT_PAST_DAYS * 86_400_000;
const COLUMNS =
  "@4xl:grid-cols-[6.5rem_minmax(7rem,1fr)_2.5rem_19rem_minmax(14rem,1.6fr)]";

export function PlansTab() {
  const { t } = useLingui();
  const plans = useQuery({
    ...orpc.monitoring.plans.queryOptions(),
    refetchInterval: 60_000,
  });
  if (plans.isPending)
    return <SkeletonRows rows={3} label={t`Loading plans…`} />;
  if (plans.isError)
    return (
      <InlineError
        message={t`Plans could not be loaded.`}
        onRetry={() => void plans.refetch()}
        isRetrying={plans.isFetching}
      />
    );
  if (plans.data.plans.length === 0)
    return (
      <EmptyState
        title={t`No plan quota yet`}
        description={t`Plans appear after a subscription connection reports its quota.`}
        action={
          <Button variant="outline" render={<Link to="/settings/models" />}>
            <Trans>Open model providers</Trans>
          </Button>
        }
      />
    );
  const { now } = plans.data;
  return (
    <div className="@container">
      <div role="table" aria-label={t`Plans`} className="text-sm">
        <div
          role="row"
          className={cn(
            "hidden gap-x-4 border-b pb-1.5 text-xs text-muted-foreground @4xl:grid",
            COLUMNS,
          )}
        >
          <span role="columnheader">
            <Trans>Window</Trans>
          </span>
          <span role="columnheader">
            <Trans>Now</Trans>
          </span>
          <span role="columnheader" className="text-right">
            <Trans>Used</Trans>
          </span>
          <span role="columnheader">
            <Trans>Forecast</Trans>
          </span>
          <span role="columnheader" className="inline-flex items-center gap-1">
            <Trans>Past windows</Trans>
            <InfoHint label={t`Past windows`}>
              <Trans>
                Final use of each past window: the last {PLAN_WEEKLY_PAST}{" "}
                weekly windows, and the 5-hour windows of the last{" "}
                {PLAN_SHORT_PAST_DAYS} days. Red ran out. Typical is the median.
              </Trans>
            </InfoHint>
          </span>
        </div>
        {plans.data.plans.map((plan) => (
          <PlanRows key={plan.connectionId} plan={plan} now={now} />
        ))}
      </div>
    </div>
  );
}

function PlanRows({ plan, now }: { plan: PlanDto; now: number }) {
  const percent = usePercent();
  const label = useQuotaWindowLabel();
  const verdict = planVerdict(plan.windows);
  const ranOut = verdict?.kind === "overused" ? verdict.ranOut : 0;
  const weeks = verdict?.kind === "overused" ? verdict.weeks : 0;
  const typical = verdict?.kind === "underused" ? percent(verdict.typical) : "";
  return (
    <div role="rowgroup" className="border-b py-3">
      <div role="row" className="mb-1.5 flex flex-wrap items-baseline gap-x-3">
        <span role="rowheader" className="font-medium">
          {plan.name}
        </span>
        {verdict === null ? null : (
          <span className="text-xs text-muted-foreground">
            {verdict.kind === "overused" ? (
              <span>
                <TriangleAlertIcon
                  aria-hidden
                  className="me-1 inline size-3.5 -translate-y-px text-attention"
                />
                <Trans>
                  <span className="font-medium text-attention">Overused</span>,
                  weekly limits ran out in {ranOut} of the last {weeks} weeks
                </Trans>
              </span>
            ) : (
              <Trans>Underused, weekly use is typically {typical}</Trans>
            )}
          </span>
        )}
      </div>
      {plan.windows.map((window) => {
        const name = label(window.id, window.durationMs);
        const forecast = planForecast(window.current, now);
        return (
          <div
            key={window.id}
            role="row"
            className={cn(
              "grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-1.5 @4xl:py-1",
              COLUMNS,
            )}
          >
            <span role="cell" className="text-muted-foreground">
              {name}
            </span>
            <span
              role="cell"
              className="order-3 col-span-2 @4xl:order-none @4xl:col-span-1"
            >
              <PlanNowBar forecast={forecast} label={name} />
            </span>
            <span role="cell" className="text-right tabular-nums">
              {window.current === null ? "–" : percent(window.current.used)}
            </span>
            <span
              role="cell"
              className="order-4 col-span-2 flex flex-wrap items-center gap-x-2 @4xl:order-none @4xl:col-span-1"
            >
              <PlanStatus
                forecast={forecast}
                reset={window.current?.reset ?? null}
              />
              <PlanFaster forecast={forecast} />
            </span>
            <span
              role="cell"
              className="order-5 col-span-2 @4xl:order-none @4xl:col-span-1"
            >
              <PastWindows window={window} name={name} now={now} />
            </span>
          </div>
        );
      })}
    </div>
  );
}

const HEIGHT = 40;
const LABEL_GAP = 12;

function PastWindows({
  window,
  name,
  now,
}: {
  window: PlanWindowDto;
  name: string;
  now: number;
}) {
  const { t, i18n } = useLingui();
  const percent = usePercent();
  const past = window.past;
  if (past.length === 0)
    return (
      <span className="text-xs text-muted-foreground">
        <Trans>No past windows yet</Trans>
      </span>
    );
  const weekly = isWeeklyWindow(window.durationMs);
  const day = new Intl.DateTimeFormat(i18n.locale, {
    month: "short",
    day: "numeric",
  });
  const dayTime = new Intl.DateTimeFormat(i18n.locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const time = new Intl.DateTimeFormat(i18n.locale, {
    hour: "numeric",
    minute: "2-digit",
  });
  const from = Math.min(
    past[0]?.start ?? now,
    weekly ? now : now - SHORT_PAST_MS,
  );
  const to = weekly ? (past.at(-1)?.reset ?? now) : now;
  const finals = past.map((p) => p.used);
  const typical = median(finals) ?? 0;
  const highest = Math.max(...finals);
  const ranOut = past.filter((p) => p.ranOutAt !== null).length;
  const count = past.length;
  const y = (value: number) => HEIGHT - Math.min(1, value) * HEIGHT;
  let typicalY = y(typical);
  let highestY = y(highest);
  if (typicalY - highestY < LABEL_GAP) {
    highestY = Math.max(5, (typicalY + highestY) / 2 - LABEL_GAP / 2);
    typicalY = highestY + LABEL_GAP;
  }
  const typicalText = percent(typical);
  const highestText = percent(highest);
  const describe = (p: PlanWindowDto["past"][number]) => {
    const used = percent(p.used);
    const start = weekly ? day.format(p.start) : dayTime.format(p.start);
    const end = weekly ? day.format(p.reset) : time.format(p.reset);
    if (p.ranOutAt === null) return t`${start} to ${end}: ${used} used`;
    const at = weekly ? dayTime.format(p.ranOutAt) : time.format(p.ranOutAt);
    return t`${start} to ${end}: ${used} used, ran out ${at}`;
  };
  return (
    <figure
      aria-label={t`${name} past windows: typical ${typicalText}, highest ${highestText}, ${ranOut} of ${count} ran out`}
      className="block w-full"
    >
      <span className="flex w-full items-stretch gap-1.5">
        <span
          className="relative flex w-full items-end gap-px border-b"
          style={{ height: HEIGHT }}
        >
          {past.map((p) => (
            <Tooltip key={p.reset}>
              <TooltipTrigger
                render={<span />}
                role="img"
                aria-label={describe(p)}
                tabIndex={0}
                className={cn(
                  "relative block h-full cursor-default bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  weekly ? "flex-1" : "absolute bottom-0",
                )}
                style={
                  weekly
                    ? undefined
                    : {
                        left: `${String(((p.start - from) / (to - from)) * 100)}%`,
                        width: `max(2px, calc(${String((window.durationMs / (to - from)) * 100)}% - 1px))`,
                      }
                }
              >
                <span
                  className={cn(
                    "absolute inset-x-0 bottom-0 block",
                    p.ranOutAt === null ? "bg-foreground/55" : "bg-failed",
                  )}
                  style={{
                    height: `${String(Math.max(0.04, Math.min(1, p.used)) * 100)}%`,
                  }}
                />
              </TooltipTrigger>
              <TooltipContent>{describe(p)}</TooltipContent>
            </Tooltip>
          ))}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-foreground"
            style={{ top: y(typical) }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 border-t border-foreground/50"
            style={{ top: y(highest) }}
          />
        </span>
        <span
          aria-hidden
          className="relative w-20 shrink-0 text-[11px] leading-3 text-muted-foreground tabular-nums"
          style={{ height: HEIGHT }}
        >
          <span
            className="absolute left-0 -translate-y-1/2 whitespace-nowrap"
            style={{ top: highestY }}
          >
            <Trans>highest {highestText}</Trans>
          </span>
          <span
            className="absolute left-0 -translate-y-1/2 whitespace-nowrap text-foreground"
            style={{ top: typicalY }}
          >
            <Trans>typical {typicalText}</Trans>
          </span>
        </span>
      </span>
      <span
        aria-hidden
        className="mt-0.5 flex justify-between pr-[5.375rem] text-[11px] leading-4 text-muted-foreground tabular-nums"
      >
        <span>{day.format(from)}</span>
        {ranOut > 0 ? (
          <span className="text-failed">
            <Trans>
              {ranOut} of {count} ran out
            </Trans>
          </span>
        ) : null}
        <span>{weekly ? day.format(to) : <Trans>Now</Trans>}</span>
      </span>
    </figure>
  );
}
