import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { TriangleAlertIcon } from "lucide-react";
import { type PointerEvent, useState } from "react";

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

import { median, planForecast, planVerdict } from "./planForecast";
import { PlanFaster, usePercent } from "./PlanQuota";

const SHORT_PAST_MS = PLAN_SHORT_PAST_DAYS * 86_400_000;
const COLUMNS =
  "@4xl:grid-cols-[6.5rem_2.5rem_minmax(14rem,1fr)_minmax(14rem,1fr)]";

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
          <span role="columnheader" className="text-right">
            <Trans>Used</Trans>
          </span>
          <span role="columnheader">
            <Trans>Current window</Trans>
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
        <span
          role="rowheader"
          title={plan.name}
          className="max-w-full truncate font-medium"
        >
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
      {plan.windows.map((window) => (
        <WindowRow
          key={window.id}
          window={window}
          name={label(window.id, window.durationMs)}
          now={now}
        />
      ))}
    </div>
  );
}

function WindowRow({
  window,
  name,
  now,
}: {
  window: PlanWindowDto;
  name: string;
  now: number;
}) {
  const percent = usePercent();
  return (
    <div
      role="row"
      className={cn(
        "grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-1.5 @4xl:py-1",
        COLUMNS,
      )}
    >
      <span role="cell" className="text-muted-foreground">
        {name}
      </span>
      <span role="cell" className="text-right tabular-nums">
        {window.current === null ? "–" : percent(window.current.used)}
      </span>
      <span
        role="cell"
        className="order-3 col-span-2 @4xl:order-none @4xl:col-span-1"
      >
        <CurrentWindow window={window} name={name} now={now} />
      </span>
      <span
        role="cell"
        className="order-4 col-span-2 @4xl:order-none @4xl:col-span-1"
      >
        <PastWindows window={window} name={name} now={now} />
      </span>
    </div>
  );
}

const HEIGHT = 40;
const LABEL_GAP = 13;

function CurrentWindow({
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
  const [hover, setHover] = useState<number | null>(null);
  const current = window.current;
  const forecast = planForecast(current, now);
  if (current === null || forecast.state === "idle")
    return (
      <span className="text-xs text-muted-foreground">
        <Trans>Starts with the next call</Trans>
      </span>
    );
  const weekly = isWeeklyWindow(window.durationMs);
  const span = current.reset - current.start;
  const x = (at: number) =>
    Math.min(100, Math.max(0, ((at - current.start) / span) * 100));
  const yPct = (used: number) => (1 - Math.min(1, used)) * 100;
  const path = current.readings
    .map((r, i) =>
      i === 0
        ? `M${String(x(r.at))},${String(yPct(r.used))}`
        : `H${String(x(r.at))}V${String(yPct(r.used))}`,
    )
    .join("");
  const last = current.readings.at(-1);
  const over = forecast.state === "runsOut" || forecast.state === "ranOut";
  const out =
    forecast.state === "runsOut"
      ? Math.min(current.reset, now + forecast.runsOutIn)
      : null;
  const end =
    last === undefined || forecast.state === "early"
      ? null
      : out !== null
        ? { at: out, used: 1 }
        : { at: current.reset, used: Math.min(1, forecast.projected) };
  const short = (ms: number) => {
    const [value, unit]: [number, "minute" | "hour" | "day"] =
      ms < 3_600_000
        ? [Math.max(5, Math.round(ms / 300_000) * 5), "minute"]
        : ms < 2 * 86_400_000
          ? [Math.round(ms / 3_600_000), "hour"]
          : [Math.round(ms / 86_400_000), "day"];
    return new Intl.NumberFormat(i18n.locale, {
      style: "unit",
      unit,
      unitDisplay: "narrow",
    }).format(value);
  };
  const left = forecast.state === "runsOut" ? short(forecast.runsOutIn) : "";
  const lands = percent(Math.min(1, forecast.projected));
  const label =
    forecast.state === "ranOut"
      ? t`ran out`
      : forecast.state === "runsOut"
        ? t`runs out in ${left}`
        : forecast.state === "ok"
          ? t`on pace ${lands}`
          : null;
  const labelY =
    end === null
      ? 0
      : Math.max(5, Math.min(HEIGHT - 5, (yPct(end.used) / 100) * HEIGHT));
  const stamp = new Intl.DateTimeFormat(
    i18n.locale,
    weekly
      ? { month: "short", day: "numeric" }
      : { hour: "numeric", minute: "2-digit" },
  );
  const dayTime = new Intl.DateTimeFormat(i18n.locale, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const readout = (fraction: number) => {
    const at = current.start + fraction * span;
    if (last !== undefined && at > last.at) {
      if (end === null || at > end.at) return null;
      const share = (at - last.at) / Math.max(1, end.at - last.at);
      const used = last.used + share * (end.used - last.used);
      const when = dayTime.format(at);
      const value = percent(used);
      return { at, used, text: t`Forecast ${when}: ${value}` };
    }
    const reading = current.readings.findLast((r) => r.at <= at);
    if (reading === undefined) return null;
    const when = dayTime.format(reading.at);
    const value = percent(reading.used);
    return {
      at: reading.at,
      used: reading.used,
      text: t`Used ${when}: ${value}`,
    };
  };
  const point = hover === null ? null : readout(hover);
  const pointAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setHover(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)));
  };
  const usedText = percent(forecast.used);
  const passedText = percent(forecast.elapsed);
  const summary =
    label === null
      ? t`${name}: ${usedText} used, ${passedText} of the window passed`
      : forecast.faster
        ? t`${name}: ${usedText} used, ${passedText} of the window passed, ${label}, faster in the last hour`
        : t`${name}: ${usedText} used, ${passedText} of the window passed, ${label}`;
  return (
    <figure aria-label={summary} className="block w-full">
      <span className="flex w-full items-stretch gap-1.5">
        <span
          className="relative block w-full touch-none"
          onPointerMove={pointAt}
          onPointerDown={pointAt}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setHover(null);
          }}
        >
          <svg
            aria-hidden
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="block w-full overflow-visible border-b"
            style={{ height: HEIGHT }}
          >
            <rect
              x="0"
              y="0"
              width={forecast.elapsed * 100}
              height="100"
              fill="var(--muted)"
            />
            <line
              x1="0"
              x2="100"
              y1="0"
              y2="0"
              stroke="var(--border)"
              vectorEffect="non-scaling-stroke"
            />
            {last !== undefined && end !== null ? (
              <line
                x1={x(last.at)}
                y1={yPct(last.used)}
                x2={x(end.at)}
                y2={yPct(end.used)}
                stroke={over ? "var(--attention)" : "var(--muted-foreground)"}
                strokeDasharray="3 3"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
            <path
              d={path}
              fill="none"
              stroke={
                forecast.state === "ranOut"
                  ? "var(--failed)"
                  : "var(--foreground)"
              }
              strokeWidth="1.5"
              vectorEffect="non-scaling-stroke"
            />
            {point === null ? null : (
              <line
                x1={x(point.at)}
                x2={x(point.at)}
                y1="0"
                y2="100"
                stroke="var(--muted-foreground)"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {point === null ? null : (
            <span
              aria-hidden
              className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-foreground"
              style={{
                left: `${String(x(point.at))}%`,
                top: `${String(yPct(point.used))}%`,
              }}
            />
          )}
          {point === null ? null : (
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-full z-10 mb-1 -translate-x-1/2 rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap tabular-nums shadow-md"
              style={{ left: `${String(x(point.at))}%` }}
            >
              {point.text}
            </span>
          )}
        </span>
        <span
          aria-hidden
          className="relative w-20 shrink-0 text-[11px] leading-3 tabular-nums"
          style={{ height: HEIGHT }}
        >
          {label === null ? null : (
            <span
              className={cn(
                "absolute left-0 -translate-y-1/2 whitespace-nowrap",
                forecast.state === "ranOut"
                  ? "text-failed"
                  : forecast.state === "runsOut"
                    ? "font-medium text-attention"
                    : "text-foreground",
              )}
              style={{ top: labelY }}
            >
              {label}
            </span>
          )}
        </span>
      </span>
      <span className="mt-0.5 flex items-center justify-between pr-[5.375rem] text-[11px] leading-4 text-muted-foreground tabular-nums">
        <span aria-hidden>{stamp.format(current.start)}</span>
        <PlanFaster forecast={forecast} />
        <span aria-hidden>{stamp.format(current.reset)}</span>
      </span>
    </figure>
  );
}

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
  const weekly = isWeeklyWindow(window.durationMs);
  const to = weekly ? (window.current?.start ?? now) : now;
  const from = weekly
    ? to - PLAN_WEEKLY_PAST * window.durationMs
    : now - SHORT_PAST_MS;
  const past = window.past;
  if (past.length === 0)
    return (
      <span className="text-xs text-muted-foreground">
        <Trans>No past windows yet</Trans>
      </span>
    );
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
  const same = typicalText === highestText;
  const firstStart = Math.min(...past.map((p) => p.start));
  const firstLeft = `${String(Math.max(0, ((firstStart - from) / (to - from)) * 100))}%`;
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
          className="relative flex w-full items-end gap-px overflow-hidden border-b"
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
                  "absolute bottom-0",
                )}
                style={{
                  left: `${String(((p.start - from) / (to - from)) * 100)}%`,
                  width: `max(2px, calc(${String((window.durationMs / (to - from)) * 100)}% - ${weekly ? "2px" : "1px"}))`,
                }}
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
            className="pointer-events-none absolute right-0 border-t border-dashed border-foreground"
            style={{ top: y(typical), left: firstLeft }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 border-t border-foreground/50"
            style={{ top: y(highest), left: firstLeft }}
          />
        </span>
        <span
          aria-hidden
          className="relative w-20 shrink-0 text-[11px] leading-3 text-muted-foreground tabular-nums"
          style={{ height: HEIGHT }}
        >
          {same ? null : (
            <span
              className="absolute left-0 -translate-y-1/2 whitespace-nowrap"
              style={{ top: highestY }}
            >
              <Trans>highest {highestText}</Trans>
            </span>
          )}
          <span
            className="absolute left-0 -translate-y-1/2 whitespace-nowrap text-foreground"
            style={{ top: same ? y(typical) : typicalY }}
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
