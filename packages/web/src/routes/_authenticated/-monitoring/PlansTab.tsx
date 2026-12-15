import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { TriangleAlertIcon } from "lucide-react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";

import { isolatedDot } from "@/components/monitoring/isolatedDot";
import { seriesColors } from "@/components/monitoring/MetricGraph";
import { useQuotaWindowLabel } from "@/components/monitoring/quotaWindowLabel";
import { longRange, timeTicks } from "@/components/monitoring/timeTicks";
import {
  InlineError,
  SkeletonRows,
  EmptyState,
} from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import type {
  MonitoringPlansDto,
  MonitoringRange,
  PlanWindowHistoryDto,
} from "@/definitions/monitoring.defn";
import { orpc } from "@/lib/orpc";

const HOUR = 3_600_000;

export function PlansTab({ range }: { range: MonitoringRange }) {
  const { t } = useLingui();
  const plans = useQuery({
    ...orpc.monitoring.plans.queryOptions({ input: { range } }),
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
        title={t`No plan quota in this range`}
        description={t`Plans appear after a subscription connection reports its quota.`}
        action={
          <Button variant="outline" render={<Link to="/settings/models" />}>
            <Trans>Open model providers</Trans>
          </Button>
        }
      />
    );
  return (
    <>
      {plans.data.plans.map((plan, index) => (
        <PlanSection
          key={plan.connectionId}
          plan={plan}
          data={plans.data}
          first={index === 0}
        />
      ))}
    </>
  );
}

function PlanSection({
  plan,
  data,
  first,
}: {
  plan: MonitoringPlansDto["plans"][number];
  data: MonitoringPlansDto;
  first: boolean;
}) {
  const { t, i18n } = useLingui();
  const windowLabel = useQuotaWindowLabel();
  const now = data.now;
  const percent = (v: number) =>
    new Intl.NumberFormat(i18n.locale, {
      style: "percent",
      maximumFractionDigits: 0,
    }).format(v);
  const long = longRange(data.effectiveFrom, data.effectiveTo);
  const axisTime = new Intl.DateTimeFormat(
    i18n.locale,
    long
      ? { month: "short", day: "numeric" }
      : { hour: "numeric", minute: "2-digit" },
  );
  const exact = new Intl.DateTimeFormat(i18n.locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  const windows = plan.windows.map((w, index) => ({
    ...w,
    label: windowLabel(w.id, w.durationMs),
    color: seriesColors[index % seriesColors.length] ?? "var(--foreground)",
  }));
  const rows = (windows[0]?.points ?? []).map((point, index) => ({
    at: point.at,
    ...Object.fromEntries(
      windows.map((w, j) => [`u${j}`, w.points[index]?.utilization ?? null]),
    ),
  }));
  const top = Math.max(
    0,
    ...windows.flatMap((w) => w.points.map((p) => p.utilization ?? 0)),
  );
  const ticks = top > 1.5 ? [0, 0.5, 1, 1.5, 2] : [0, 0.5, 1, 1.5];
  const name = plan.name ?? t`Removed connection`;
  const hasUtilization = top > 0;
  return (
    <section
      aria-labelledby={`plan-${plan.connectionId}`}
      className={cn("space-y-4", !first && "border-t pt-5")}
    >
      <h2 id={`plan-${plan.connectionId}`} className="text-heading">
        {plan.name === null ? (
          name
        ) : (
          <Link to="/settings/models" className="hover:underline">
            {name}
          </Link>
        )}
      </h2>
      <ul className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm tabular-nums sm:grid-cols-[auto_auto_1fr]">
        {windows.map((w) => (
          <WindowStatus
            key={w.id}
            window={w}
            label={w.label}
            color={w.color}
            now={now}
            percent={percent}
          />
        ))}
      </ul>
      {hasUtilization ? (
        <figure className="space-y-2 tabular-nums">
          <figcaption className="font-medium">
            <Trans>Utilization</Trans>
          </figcaption>
          <p className="sr-only">
            <Trans>
              Quota used divided by the share of the window that has passed.
              Above 100% runs out before the reset.
            </Trans>
          </p>
          <ChartContainer className="h-44 w-full" config={{}}>
            <ComposedChart
              accessibilityLayer
              data={rows}
              margin={{ top: 14, bottom: 0, left: 0, right: 8 }}
            >
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="at"
                type="number"
                domain={[data.effectiveFrom, data.effectiveTo]}
                tickLine={false}
                axisLine={false}
                ticks={timeTicks(data.effectiveFrom, data.effectiveTo)}
                interval={0}
                tickFormatter={(at: number) => axisTime.format(at)}
              />
              <YAxis
                domain={[0, ticks.at(-1) ?? 1.5]}
                ticks={ticks}
                tickFormatter={percent}
                tickLine={false}
                axisLine={false}
                width="auto"
                allowDataOverflow
              />
              <ReferenceLine
                y={1}
                stroke="var(--foreground)"
                strokeDasharray="3 3"
                label={{
                  value: t`Runs out at reset`,
                  position: "insideBottomRight",
                  fill: "var(--muted-foreground)",
                  fontSize: 11,
                }}
              />
              <ChartTooltip
                filterNull={false}
                cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
                content={({ active, label }) => {
                  if (!active || typeof label !== "number") return null;
                  const pointText = (
                    point: PlanWindowHistoryDto["points"][number] | undefined,
                  ) => {
                    if (point?.used == null) return t`No reading`;
                    const used = percent(point.used);
                    if (point.utilization == null) return t`${used} used`;
                    const utilization = percent(point.utilization);
                    return t`${used} used, utilization ${utilization}`;
                  };
                  const index = rows.findIndex((row) => row.at === label);
                  return (
                    <div
                      role="status"
                      aria-atomic="true"
                      className="w-72 space-y-1 rounded-md border bg-popover p-2 text-xs tabular-nums shadow-md"
                    >
                      <div className="font-medium">{exact.format(label)}</div>
                      {windows.map((w) => {
                        const point = w.points[index];
                        return (
                          <div key={w.id} className="flex items-center gap-1.5">
                            <span
                              aria-hidden
                              className="inline-block h-0.5 w-3"
                              style={{ background: w.color }}
                            />
                            <span className="flex-1">{w.label}</span>
                            <span>{pointText(point)}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                }}
              />
              {windows.map((w, j) => (
                <Line
                  key={w.id}
                  dataKey={`u${j}`}
                  name={w.label}
                  stroke={w.color}
                  strokeWidth={1.5}
                  dot={isolatedDot(
                    w.points.map((p) => p.utilization),
                    w.color,
                  )}
                  activeDot={false}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </ComposedChart>
          </ChartContainer>
        </figure>
      ) : null}
      <figure className="space-y-2 tabular-nums">
        <figcaption className="font-medium">
          <Trans>Used per window</Trans>
        </figcaption>
        <div className="space-y-1">
          {windows.map((w) => (
            <WindowBars
              key={w.id}
              window={w}
              label={w.label}
              color={w.color}
              from={data.effectiveFrom}
              to={data.effectiveTo}
              now={now}
              percent={percent}
              exact={exact}
            />
          ))}
          <div
            className="relative mx-2 h-4 text-xs text-muted-foreground"
            aria-hidden
          >
            {timeTicks(data.effectiveFrom, data.effectiveTo).map((at) => (
              <span
                key={at}
                className="absolute -translate-x-1/2 whitespace-nowrap"
                style={{
                  left: `${((at - data.effectiveFrom) / (data.effectiveTo - data.effectiveFrom)) * 100}%`,
                }}
              >
                {axisTime.format(at)}
              </span>
            ))}
          </div>
        </div>
      </figure>
    </section>
  );
}

function current(window: PlanWindowHistoryDto, now: number) {
  const run = window.runs.at(-1);
  return run && run.reset > now ? run : undefined;
}

function WindowStatus({
  window,
  label,
  color,
  now,
  percent,
}: {
  window: PlanWindowHistoryDto;
  label: string;
  color: string;
  now: number;
  percent: (v: number) => string;
}) {
  const { t, i18n } = useLingui();
  const run = current(window, now);
  const span = (ms: number) => {
    const hours = Math.max(1, Math.round(ms / HOUR));
    const unit = (value: number, kind: "hour" | "day") =>
      new Intl.NumberFormat(i18n.locale, {
        style: "unit",
        unit: kind,
        unitDisplay: "long",
      }).format(value);
    return hours >= 48
      ? unit(Math.round(hours / 24), "day")
      : unit(hours, "hour");
  };
  const elapsed = run ? (now - run.start) / (run.reset - run.start) : 0;
  const rate = run && now > run.start ? run.used / (now - run.start) : 0;
  const runsOut =
    run && run.used < 1 && rate > 0 ? (1 - run.used) / rate : undefined;
  const used = run ? percent(run.used) : "";
  const left = span(runsOut ?? 0);
  const resets = run ? span(run.reset - now) : "";
  const warn =
    run !== undefined &&
    (run.used >= 1 ||
      (elapsed >= 0.05 && runsOut !== undefined && runsOut < run.reset - now));
  return (
    <li className="contents">
      <span className="flex items-center gap-1.5 font-medium">
        <span
          aria-hidden
          className="inline-block h-0.5 w-3"
          style={{ background: color }}
        />
        {label}
      </span>
      <span>{run ? t`${used} used` : t`No window open`}</span>
      <span className="col-span-2 -mt-1 pb-1.5 pl-[18px] text-muted-foreground sm:col-span-1 sm:mt-0 sm:pb-0 sm:pl-0">
        {run === undefined ? (
          <Trans>Starts with the next call</Trans>
        ) : warn ? (
          <span className="inline-flex items-center gap-1">
            <TriangleAlertIcon
              aria-hidden
              className="size-3.5 shrink-0 text-attention"
            />
            <span>
              <span className="text-foreground">
                {run.used >= 1 ? t`Ran out,` : t`Runs out in about ${left},`}
              </span>{" "}
              {t`resets in ${resets}`}
            </span>
          </span>
        ) : (
          t`On pace, resets in ${resets}`
        )}
      </span>
    </li>
  );
}

function WindowBars({
  window,
  label,
  color,
  from,
  to,
  now,
  percent,
  exact,
}: {
  window: PlanWindowHistoryDto;
  label: string;
  color: string;
  from: number;
  to: number;
  now: number;
  percent: (v: number) => string;
  exact: Intl.DateTimeFormat;
}) {
  const { t } = useLingui();
  const span = to - from;
  const open = current(window, now);
  return (
    <div className="space-y-0.5 px-2 text-xs">
      <span className="flex justify-between text-muted-foreground">
        <span>{label}</span>
        <span aria-hidden>100%</span>
      </span>
      <ul
        aria-label={label}
        className="border-t-dashed relative h-10 border-t border-b"
        style={{ borderTopStyle: "dashed" }}
      >
        {window.runs.map((run) => {
          const a = Math.max(from, run.start);
          const b = Math.min(to, run.reset, Math.max(run.last, a + span / 200));
          if (b <= a) return null;
          const used = percent(run.used);
          const reset = exact.format(run.reset);
          const text =
            run === open
              ? t`${used} used so far, resets ${reset}`
              : t`${used} used, reset ${reset}`;
          return (
            <li
              key={run.reset}
              className="absolute bottom-0"
              title={text}
              style={{
                left: `${((a - from) / span) * 100}%`,
                width: `calc(${((b - a) / span) * 100}% - 1px)`,
                height: `${Math.max(2, Math.min(1, run.used) * 100)}%`,
                background: color,
                opacity: run === open ? 0.35 : 0.75,
              }}
            >
              <span className="sr-only">{text}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
