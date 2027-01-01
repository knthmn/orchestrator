import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { memo, useId } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceArea,
  ReferenceLine,
  XAxis,
  YAxis,
} from "recharts";

import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import { InfoHint } from "@/components/ui/info-hint";
import type {
  MonitoringDto,
  MonitoringPointDto,
  MonitoringSeriesDto,
} from "@/definitions/monitoring.defn";

import { useAgentKindLabels } from "../agent/agentKindLabels";
import { isolatedDot } from "./isolatedDot";
import {
  countMetric,
  counterMetric,
  formatMetric,
  metricHints,
  metricTitles,
} from "./metricLabels";
import { longRange, timeTicks } from "./timeTicks";

const seriesColors = [
  "var(--tint-teal)",
  "var(--tint-violet)",
  "var(--tint-pink)",
  "var(--tint-olive)",
  "var(--tint-sand)",
  "oklch(0.5 0.12 250)",
  "oklch(0.58 0.13 45)",
  "oklch(0.52 0.1 150)",
];
const OTHER_COLOR = "var(--tint-gray)";
const LABEL_SHARE = 0.025;

export function seriesColor(series: MonitoringSeriesDto, index: number) {
  return series.kind === "other"
    ? OTHER_COLOR
    : (seriesColors[index % seriesColors.length] ?? OTHER_COLOR);
}

export function niceTicks(top: number, integer: boolean, bytes: boolean) {
  if (!(top > 0)) return [0, 1];
  const unit = bytes ? (top >= 1024 ** 3 ? 1024 ** 3 : 1024 ** 2) : 1;
  const scaled = top / unit;
  const raw = scaled / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(
    integer ? 1 : 0,
    [1, 2, 5, 10].map((k) => k * power).find((k) => k >= raw) ?? 10 * power,
  );
  const count = Math.max(1, Math.ceil(scaled / step));
  return Array.from({ length: count + 1 }, (_, i) => i * step * unit);
}

export function labelledBands(
  bands: MonitoringDto["bands"],
  span: number,
): Set<MonitoringDto["bands"][number]> {
  const widest = new Map<string, MonitoringDto["bands"][number]>();
  for (const band of bands) {
    const best = widest.get(band.kind);
    if (
      band.to - band.from >= LABEL_SHARE * span &&
      (best === undefined || band.to - band.from > best.to - best.from)
    )
      widest.set(band.kind, band);
  }
  const chosen = [...widest.values()].sort((a, b) => a.from - b.from);
  const [a, b] = chosen;
  if (a && b && b.from - a.to < 0.12 * span) {
    const keep = a.to - a.from >= b.to - b.from ? a : b;
    return new Set([keep]);
  }
  return new Set(chosen);
}

function readingTotal(points: MonitoringPointDto[], field: "value" | "amount") {
  let sum: number | null = null;
  let idle = false;
  let missing = false;
  for (const point of points) {
    const reading = point[field];
    if (point.amount === null && point.value === 0) idle = true;
    else if (reading !== null) sum = (sum ?? 0) + reading;
    else if (point.missingCount > 0 || point.unknownCoverageCount > 0)
      missing = true;
  }
  return sum ?? (idle && !missing ? 0 : null);
}

export const MetricGraph = memo(function MetricGraph({
  data,
  valueId,
  compact = false,
  agent = false,
  title: titleOverride,
  max,
  compactClassName,
  chartOnly = false,
}: {
  data: MonitoringDto;
  valueId?: string;
  compact?: boolean;
  agent?: boolean;
  title?: string;
  max?: number | undefined;
  compactClassName?: string;
  chartOnly?: boolean;
}) {
  const { t, i18n } = useLingui();
  const kindLabels = useAgentKindLabels();
  const id = useId().replace(/:/g, "");
  const metric = data.metric;
  const counter = counterMetric(metric);
  const title =
    titleOverride ??
    (agent && metric === "machine_cpu_percent"
      ? t`CPU`
      : t(metricTitles[metric]));
  const hint = agent ? undefined : metricHints[metric];
  const format = (value: number | null) =>
    value === null
      ? t`No reading`
      : formatMetric(value, metric, i18n.locale, agent);
  const span = data.effectiveTo - data.effectiveFrom;
  const long = longRange(data.effectiveFrom, data.effectiveTo);
  const exact = new Intl.DateTimeFormat(
    i18n.locale,
    long
      ? { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
      : {
          hour: "numeric",
          minute: "2-digit",
          ...(data.stepSeconds < 60 ? { second: "2-digit" } : {}),
        },
  );
  const axisTime = new Intl.DateTimeFormat(
    i18n.locale,
    long
      ? { month: "short", day: "numeric" }
      : { hour: "numeric", minute: "2-digit" },
  );
  const label = (s: MonitoringSeriesDto) => {
    const count = s.count ?? 0;
    return s.kind === "total"
      ? t`All agents`
      : s.kind === "other"
        ? t`Other (${count})`
        : s.kind === "kind"
          ? (kindLabels[s.name as keyof typeof kindLabels]?.label ?? s.name)
          : s.name || (s.kind === "tag" ? t`Untagged` : t`Unknown`);
  };
  const grouped = data.series.length > 1 || data.series[0]?.kind !== "total";
  const stacked = grouped && !data.overlapping;
  const points = data.series[0]?.points ?? [];
  const totals = points.map((_, index) => {
    if (data.overall) return data.overall[index]?.value ?? null;
    return readingTotal(
      data.series.flatMap((s) => s.points[index] ?? []),
      "value",
    );
  });
  const rows = points.map((point, index) => ({
    at: point.at,
    ...Object.fromEntries(
      data.series.map((s, j) => [`s${j}`, s.points[index]?.value ?? null]),
    ),
  }));
  const allPoints = data.overall ?? data.series.flatMap((s) => s.points);
  const summary = counter
    ? readingTotal(allPoints, "amount")
    : agent && data.current !== undefined
      ? data.current
      : (totals.findLast((v) => v !== null) ?? null);
  const summaryText = format(summary);
  const cachedText =
    data.cachedShare == null
      ? null
      : new Intl.NumberFormat(i18n.locale, { style: "percent" }).format(
          data.cachedShare,
        );
  const header =
    agent && data.machineOff
      ? t`Machine off`
      : summary === null
        ? summaryText
        : !counter
          ? t`${summaryText} now`
          : cachedText === null
            ? t`${summaryText} total`
            : t`${summaryText} total, ${cachedText} cached`;
  const reported = allPoints.reduce((sum, p) => sum + p.reportedCount, 0);
  const missing = allPoints.reduce((sum, p) => sum + p.missingCount, 0);
  const unknown = allPoints.reduce((sum, p) => sum + p.unknownCoverageCount, 0);
  const calls = reported + missing + unknown;
  const peak = data.peak;
  const peakValue = peak ? format(peak.value) : "";
  const peakTime = peak ? exact.format(peak.at) : "";
  const top = Math.max(
    peak?.value ?? 0,
    ...totals.map((v) => v ?? 0),
    ...(data.overlapping
      ? data.series.flatMap((s) => s.points.map((p) => p.value ?? 0))
      : []),
  );
  const bytes = metric.endsWith("_bytes");
  const ticks = niceTicks(top * 1.15, countMetric(metric), bytes);
  const tickTop = max ?? ticks.at(-1) ?? 1;
  const axisFormat = (value: number) =>
    value === 0
      ? "0"
      : bytes
        ? tickTop >= 1024 ** 3
          ? `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(value / 1024 ** 3)} GiB`
          : `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 0 }).format(value / 1024 ** 2)} MiB`
        : formatMetric(value, metric, i18n.locale, agent);
  const hasData = (counter && calls > 0) || totals.some((v) => v !== null);
  const labelled = labelledBands(data.bands, span);
  const bandLabel = (kind: "not_recorded" | "off") =>
    kind === "off" ? t`Off` : t`Not recorded`;
  const chart = (
    <ChartContainer
      className={compact ? cn("h-8 w-14", compactClassName) : "h-40 w-full"}
      config={{}}
    >
      <ComposedChart
        accessibilityLayer={!compact}
        data={rows}
        margin={
          compact
            ? { top: 3, bottom: 3, left: 1, right: 1 }
            : { top: 16, bottom: 0, left: 0, right: 8 }
        }
      >
        {compact ? null : (
          <defs>
            <pattern
              id={`hatch${id}`}
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <line
                x1="0"
                y1="0"
                x2="0"
                y2="6"
                stroke="var(--muted-foreground)"
                strokeOpacity={0.35}
                strokeWidth={2}
              />
            </pattern>
          </defs>
        )}
        {compact ? null : (
          <CartesianGrid vertical={false} stroke="var(--border)" />
        )}
        <XAxis
          hide={compact}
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
          hide={compact}
          tickLine={false}
          axisLine={false}
          width="auto"
          ticks={ticks}
          domain={[0, tickTop]}
          tickFormatter={axisFormat}
        />
        {compact
          ? null
          : data.bands.map((band) => (
              <ReferenceArea
                key={`${band.kind}${band.from}`}
                x1={band.from}
                x2={band.to}
                stroke="none"
                ifOverflow="hidden"
                {...(band.kind === "off"
                  ? { fill: `url(#hatch${id})` }
                  : { fill: "var(--muted-foreground)", fillOpacity: 0.12 })}
                {...(labelled.has(band)
                  ? {
                      label: {
                        value: bandLabel(band.kind),
                        position: "insideTop" as const,
                        fill: "var(--muted-foreground)",
                        fontSize: 11,
                        offset: -14,
                      },
                    }
                  : {})}
              />
            ))}
        {compact ? null : (
          <ChartTooltip
            filterNull={false}
            cursor={{ stroke: "var(--muted-foreground)", strokeWidth: 1 }}
            content={({ active, label: at }) => {
              if (!active || typeof at !== "number") return null;
              const index = rows.findIndex((row) => row.at === at);
              const band = data.bands.find((b) => at >= b.from && at < b.to);
              const items = data.series
                .map((s, j) => ({
                  s,
                  j,
                  value: s.points[index]?.value ?? null,
                }))
                .sort((a, b) =>
                  a.s.kind === "other"
                    ? 1
                    : b.s.kind === "other"
                      ? -1
                      : (b.value ?? 0) - (a.value ?? 0),
                );
              return (
                <div
                  role="status"
                  aria-atomic="true"
                  className="w-60 space-y-1 rounded-md border bg-popover p-2 text-xs tabular-nums shadow-md"
                >
                  <div className="font-medium">{exact.format(at)}</div>
                  {band ? (
                    <div className="text-muted-foreground">
                      {band.kind === "off"
                        ? t`Machine off`
                        : t`Not recorded: the app was not running.`}
                    </div>
                  ) : (
                    <>
                      {grouped
                        ? items.map(({ s, j, value }) => (
                            <div
                              key={s.key}
                              className="flex items-center gap-1.5"
                            >
                              <span
                                aria-hidden
                                className="inline-block size-2 shrink-0 rounded-full"
                                style={{ background: seriesColor(s, j) }}
                              />
                              <span
                                className={cn(
                                  "min-w-0 flex-1 truncate",
                                  s.kind === "other" && "text-muted-foreground",
                                )}
                              >
                                {label(s)}
                              </span>
                              <span>{format(value)}</span>
                            </div>
                          ))
                        : null}
                      <div
                        className={cn(
                          "flex justify-between gap-2",
                          grouped && "border-t pt-1 font-medium",
                        )}
                      >
                        <span>{grouped ? t`Total` : title}</span>
                        <span>{format(totals[index] ?? null)}</span>
                      </div>
                    </>
                  )}
                </div>
              );
            }}
          />
        )}
        {data.series.map((s, j) => (
          <Area
            key={s.key}
            type="linear"
            dataKey={`s${j}`}
            name={label(s)}
            {...(stacked ? { stackId: "total" } : {})}
            stroke={seriesColor(s, j)}
            strokeOpacity={s.kind === "other" ? 0.35 : 1}
            fill={seriesColor(s, j)}
            fillOpacity={
              s.kind === "other"
                ? 0.08
                : compact
                  ? 0.12
                  : grouped
                    ? data.overlapping
                      ? 0.08
                      : 0.3
                    : 0.15
            }
            strokeWidth={grouped ? 0.75 : 1.5}
            dot={isolatedDot(
              s.points.map((p) => p.value),
              seriesColor(s, j),
            )}
            activeDot={false}
            isAnimationActive={false}
            connectNulls={false}
          />
        ))}
        {compact || peak === null ? null : (
          <ReferenceLine
            y={peak.value}
            stroke="var(--foreground)"
            strokeDasharray="2 3"
            ifOverflow="extendDomain"
            label={(props: {
              viewBox?: { x?: number; y?: number; width?: number };
            }) => (
              <text
                x={(props.viewBox?.x ?? 0) + (props.viewBox?.width ?? 0)}
                y={(props.viewBox?.y ?? 0) - 4}
                textAnchor="end"
                fontSize={11}
                fill="var(--foreground)"
                stroke="var(--background)"
                strokeWidth={3}
                paintOrder="stroke"
              >
                {t`Peak ${peakValue}, ${peakTime}`}
              </text>
            )}
          />
        )}
      </ComposedChart>
    </ChartContainer>
  );
  if (compact && chartOnly) return <span aria-hidden>{chart}</span>;
  if (compact)
    return (
      <span className="flex flex-wrap items-center gap-1 text-xs tabular-nums">
        <span aria-hidden>{chart}</span>
        <strong id={valueId}>{header}</strong>
      </span>
    );
  return (
    <figure aria-labelledby={id} className="min-w-0 space-y-2 tabular-nums">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="flex items-center gap-1">
          <h3 id={id} className="font-medium">
            {title}
          </h3>
          {hint ? <InfoHint label={title}>{t(hint)}</InfoHint> : null}
        </span>
        <span className="text-sm">{header}</span>
      </figcaption>
      {hasData ? (
        chart
      ) : (
        <p className="flex h-40 items-center justify-center bg-subtle text-sm text-muted-foreground">
          {t`Nothing recorded in this range.`}
        </p>
      )}
      {grouped && !compact ? (
        <p className="sr-only">
          {data.series
            .map(
              (s) =>
                `${label(s)}: ${format(counter ? readingTotal(s.points, "amount") : (s.points.findLast((p) => p.value !== null)?.value ?? null))}`,
            )
            .join(", ")}
        </p>
      ) : null}
      {data.overlapping ? (
        <p className="text-xs text-muted-foreground">
          {t`Agents with several tags count once in the total.`}
        </p>
      ) : null}
      {counter && missing > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t`Partial: ${reported} of ${calls} calls reported.`}
        </p>
      ) : null}
      {counter && unknown > 0 ? (
        <p className="text-xs text-muted-foreground">
          {t`Coverage unknown for ${unknown} calls.`}
        </p>
      ) : null}
      {data.truncated ? (
        <p className="text-xs text-muted-foreground">
          {t`Older data is outside retention.`}
        </p>
      ) : null}
    </figure>
  );
});
