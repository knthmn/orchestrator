import { Trans, useLingui } from "@lingui/react/macro";
import { memo, useId } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";

import { ScopeLink } from "@/components/scope/ScopeLink";
import {
  ChartContainer,
  ChartTooltip,
  type ChartConfig,
} from "@/components/ui/chart";
import type {
  MonitoringDto,
  MonitoringPointDto,
  MonitoringSeriesDto,
} from "@/definitions/monitoring.defn";

import { counterMetric, formatMetric, metricTitles } from "./metricLabels";

const colors = [
  "var(--tint-teal, oklch(0.44 0.08 195))",
  "var(--tint-violet, oklch(0.45 0.13 300))",
  "var(--tint-pink, oklch(0.47 0.14 350))",
  "var(--tint-olive, oklch(0.45 0.08 115))",
  "var(--tint-sand, oklch(0.46 0.06 75))",
  "var(--tint-gray, var(--muted-foreground))",
];
function sum(values: (number | null | undefined)[]): number | null {
  return values.some((value) => value != null)
    ? values.reduce<number>((total, value) => total + (value ?? 0), 0)
    : null;
}
function coverage(points: MonitoringPointDto[]) {
  return points.reduce(
    (all, point) => ({
      reported: all.reported + point.reportedCount,
      missing: all.missing + point.missingCount,
      unknown: all.unknown + point.unknownCoverageCount,
    }),
    { reported: 0, missing: 0, unknown: 0 },
  );
}
function Coverage({ points }: { points: MonitoringPointDto[] }) {
  const { reported, missing, unknown } = coverage(points);
  const total = reported + missing + unknown;
  return (
    <>
      {missing > 0 ? (
        <Trans>
          Partial: {reported} of {total} calls reported.
        </Trans>
      ) : null}
      {unknown > 0 ? (
        <>
          {" "}
          <Trans>Coverage unknown for {unknown} calls.</Trans>
        </>
      ) : null}
    </>
  );
}
export const MetricGraph = memo(function MetricGraph({
  data,
  comparison,
  valueId,
  compact = false,
  agent = false,
}: {
  data: MonitoringDto;
  comparison?: string;
  valueId?: string;
  compact?: boolean;
  agent?: boolean;
}) {
  const { t, i18n } = useLingui();
  const id = useId();
  const metric = data.metric;
  const counter = counterMetric(metric);
  const title =
    comparison ??
    (metric === "quota_used" ? data.series[0]?.name : undefined) ??
    (agent && metric === "machine_cpu_percent"
      ? t`CPU`
      : t(metricTitles[metric]));
  const format = (value: number | null) =>
    value === null
      ? t`No reading`
      : formatMetric(value, metric, i18n.locale, agent);
  const timestamp = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "short",
    timeStyle: data.stepSeconds < 60 ? "medium" : "short",
  });
  const date = (at: number) => timestamp.format(at);
  const axisTime = new Intl.DateTimeFormat(
    i18n.locale,
    data.effectiveTo - data.effectiveFrom > 2 * 86400_000
      ? { month: "short", day: "numeric" }
      : { hour: "numeric", minute: "2-digit" },
  );
  const label = (s: MonitoringSeriesDto) =>
    comparison
      ? s.name
      : s.kind === "total"
        ? t`All`
        : s.kind === "other"
          ? t`Other`
          : s.name || (s.kind === "tag" ? t`Untagged` : t`Unknown`);
  const config: ChartConfig = Object.fromEntries(
    data.series.map((s, index) => [
      `s${index}`,
      {
        label: label(s),
        color: colors[index % colors.length] ?? "var(--foreground)",
      },
    ]),
  );
  const rows = (data.series[0]?.points ?? []).map((point, index) => {
    const entries = data.series.map(
      (s, j) => [`s${j}`, s.points[index]?.value ?? null] as const,
    );
    return {
      at: point.at,
      ...Object.fromEntries(entries),
      total: comparison
        ? entries.some(([, v]) => v !== null)
          ? Math.max(...entries.map(([, v]) => v ?? 0))
          : null
        : data.overall
          ? (data.overall[index]?.value ?? null)
          : sum(entries.map((entry) => entry[1])),
    };
  });
  const allPoints = data.overall ?? data.series.flatMap((s) => s.points);
  const peak = rows.reduce<(typeof rows)[number] | undefined>(
    (highest, row) =>
      row.total !== null &&
      (highest?.total == null || row.total > highest.total)
        ? row
        : highest,
    undefined,
  );
  const value = counter
    ? sum(allPoints.map((p) => p.amount))
    : (rows.at(-1)?.total ?? null);
  const current =
    agent && data.machineOff
      ? t`Machine off`
      : format(agent && data.current !== undefined ? data.current : value);
  const peakValue = format(peak?.total ?? null);
  const peakTime = peak ? date(peak.at) : "";
  const graph = (
    <ChartContainer
      className={compact ? "h-8 w-14" : "h-40 w-full"}
      config={config}
    >
      <AreaChart
        accessibilityLayer={!compact}
        data={rows}
        margin={
          compact
            ? { top: 3, bottom: 3, left: 1, right: 1 }
            : { top: 6, bottom: 0, left: 6, right: 24 }
        }
      >
        {!compact ? (
          <CartesianGrid vertical={false} stroke="var(--border)" />
        ) : null}
        <XAxis
          hide={compact}
          dataKey="at"
          tickLine={false}
          axisLine={false}
          minTickGap={36}
          tickFormatter={(at: number) => axisTime.format(at)}
          interval="preserveStartEnd"
        />
        <YAxis
          hide={compact}
          tickLine={false}
          axisLine={false}
          width="auto"
          tickFormatter={format}
        />
        {!compact ? (
          <ChartTooltip
            filterNull={false}
            content={({ active, label: at }) => {
              if (!active || typeof at !== "number") return null;
              const index = rows.findIndex((row) => row.at === at);
              return (
                <div
                  role="status"
                  aria-atomic="true"
                  className="max-w-64 space-y-1 rounded-md border bg-popover p-2 text-xs break-words shadow-md"
                >
                  <strong>{date(at)}</strong>
                  {data.series.map((s) => {
                    const p = s.points[index];
                    return (
                      <div key={s.key}>
                        {label(s)}: {format(p?.value ?? null)}{" "}
                        {p ? <Coverage points={[p]} /> : null}
                      </div>
                    );
                  })}
                </div>
              );
            }}
          />
        ) : null}
        {data.series.map((s, index) => (
          <Area
            key={s.key}
            type="linear"
            dataKey={`s${index}`}
            name={label(s)}
            {...(!comparison && !data.overlapping && data.series.length > 1
              ? { stackId: "total" }
              : {})}
            stroke={`var(--color-s${index})`}
            fill={`var(--color-s${index})`}
            fillOpacity={compact ? 0.12 : 0.22}
            dot={(props: { cx?: number; cy?: number; index?: number }) => {
              const i = props.index ?? -1;
              const isolated =
                i >= 0 &&
                s.points[i]?.value != null &&
                s.points[i - 1]?.value == null &&
                s.points[i + 1]?.value == null;
              return isolated ? (
                <circle
                  key={i}
                  cx={props.cx}
                  cy={props.cy}
                  r={2.5}
                  fill={`var(--color-s${index})`}
                />
              ) : null;
            }}
            strokeWidth={2}
            isAnimationActive={false}
            connectNulls={false}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  );
  if (compact)
    return (
      <span className="flex flex-wrap items-center gap-1 text-xs tabular-nums">
        <span aria-hidden>{graph}</span>
        <strong id={valueId}>{current}</strong>
      </span>
    );
  return (
    <figure aria-labelledby={id} className="min-w-0 space-y-2 tabular-nums">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={id} className="font-medium">
          {title}
        </h3>
        <span className="text-sm">
          {comparison && counter ? <Trans>Range totals: </Trans> : null}
          {comparison ? (
            data.series
              .map(
                (s) =>
                  `${label(s)}: ${format(counter ? sum(s.points.map((p) => p.amount)) : (s.points.at(-1)?.value ?? null))}`,
              )
              .join(" / ")
          ) : counter ? (
            <Trans>Total: {current}</Trans>
          ) : (
            current
          )}
        </span>
      </figcaption>
      {peak === undefined ? (
        <p className="flex h-40 items-center justify-center bg-subtle text-sm text-muted-foreground">
          <Trans>No data in this range.</Trans>
        </p>
      ) : (
        <>
          {graph}
          <p className="text-xs text-muted-foreground">
            <Trans>
              Peak: {peakValue} at {peakTime}.
            </Trans>
          </p>
        </>
      )}
      {comparison || data.series.some((s) => s.kind !== "total") ? (
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {data.series.map((s, index) => (
            <li
              key={s.key}
              className="flex min-w-0 items-baseline gap-1 break-all"
            >
              <span
                aria-hidden
                className="inline-block size-2 rounded-full"
                style={{ background: config[`s${index}`]?.color }}
              />{" "}
              {s.scopeSlug ? (
                <ScopeLink scope={{ name: s.name, slug: s.scopeSlug }} />
              ) : (
                label(s)
              )}
              :{" "}
              {format(
                counter
                  ? sum(s.points.map((p) => p.amount))
                  : (s.points.at(-1)?.value ?? null),
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {data.overlapping ? (
        <p className="text-xs text-muted-foreground">
          <Trans>Tags overlap. Each agent counts once in the total.</Trans>
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        <Coverage points={allPoints} />
      </p>
      {data.freshness.provisional ||
      data.freshness.importPending ||
      data.freshness.pendingSources > 0 ||
      data.truncated ||
      data.freshness.droppedGaugeSamples > 0 ? (
        <p className="text-xs text-muted-foreground">
          {data.freshness.provisional ? (
            <Trans>Latest samples are provisional. </Trans>
          ) : null}
          {data.freshness.importPending || data.freshness.pendingSources > 0 ? (
            <Trans>History is catching up. </Trans>
          ) : null}
          {data.truncated ? (
            <Trans>Older data is outside retention. </Trans>
          ) : null}
          {data.freshness.droppedGaugeSamples > 0 ? (
            <Trans>Some machine samples were dropped.</Trans>
          ) : null}
        </p>
      ) : null}
    </figure>
  );
});
