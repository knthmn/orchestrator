import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
} from "recharts";

import { isolatedDot } from "@/components/monitoring/isolatedDot";
import { InlineError, SkeletonRows } from "@/components/page/ListStates";
import { ChartContainer, ChartTooltip } from "@/components/ui/chart";
import type {
  QuotaHistoryInput,
  QuotaHistoryDto,
} from "@/definitions/modelQuota.defn";
import { orpc } from "@/lib/orpc";

export default function QuotaHistory({ input }: { input: QuotaHistoryInput }) {
  const { t } = useLingui();
  const history = useQuery({
    ...orpc.modelConnections.quotaHistory.queryOptions({ input }),
    refetchInterval: 60_000,
  });
  return (
    <>
      {history.isPending ? (
        <SkeletonRows
          variant="compact"
          rows={1}
          label={t`Loading quota history…`}
        />
      ) : null}
      {history.isError ? (
        <InlineError
          message={t`Quota history could not be loaded.`}
          onRetry={() => void history.refetch()}
          isRetrying={history.isFetching}
        />
      ) : null}
      {history.data ? <HistoryPlot data={history.data} /> : null}
    </>
  );
}

function HistoryPlot({ data }: { data: QuotaHistoryDto }) {
  const { i18n, t } = useLingui();
  const observed = data.points.filter((p) => p.used !== null);
  const last = observed.at(-1);
  const axis = new Intl.DateTimeFormat(
    i18n.locale,
    data.end - data.start > 2 * 86400_000
      ? { month: "short", day: "numeric" }
      : { hour: "numeric", minute: "2-digit" },
  );
  const exact = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "short",
    timeStyle: "short",
  });
  const percent = (v: number) =>
    new Intl.NumberFormat(i18n.locale, {
      style: "percent",
      maximumFractionDigits: 1,
    }).format(v / 100);
  const elapsed = (at: number) =>
    (100 * (at - data.start)) / (data.end - data.start);
  const points = [
    ...(data.points[0]?.at === data.start
      ? []
      : [{ at: data.start, used: null }]),
    ...data.points,
    ...(data.points.at(-1)?.at === data.end
      ? []
      : [{ at: data.end, used: null }]),
  ].map((p) => ({ ...p, elapsed: data.known ? elapsed(p.at) : null }));
  const usedLabel = t`Observed usage`;
  const elapsedLabel = t`Elapsed time`;
  return (
    <div className="space-y-1 text-xs text-muted-foreground">
      {last?.used != null ? (
        <>
          <p className="sr-only">
            {exact.format(last.at)}. {usedLabel}: {percent(last.used)}.{" "}
            {data.known
              ? `${elapsedLabel}: ${percent(elapsed(last.at))}`
              : null}
          </p>
          <ChartContainer config={{}} className="h-40 w-full">
            <ComposedChart
              accessibilityLayer
              data={points}
              margin={{ top: 6, right: 18, bottom: 0, left: 0 }}
            >
              <CartesianGrid vertical={false} stroke="var(--border)" />
              <XAxis
                type="number"
                dataKey="at"
                domain={[data.start, data.end]}
                tickFormatter={(v: number) => axis.format(v)}
                tickLine={false}
                axisLine={false}
                minTickGap={28}
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 50, 100]}
                width="auto"
                tickFormatter={percent}
                tickLine={false}
                axisLine={false}
              />
              <ChartTooltip
                labelFormatter={(v) => exact.format(Number(v))}
                filterNull={false}
                formatter={(v, name) => [
                  typeof v === "number" ? percent(v) : t`No reading`,
                  name,
                ]}
              />
              {data.known ? (
                <Area
                  type="linear"
                  dataKey="elapsed"
                  name={elapsedLabel}
                  fill="var(--muted-foreground)"
                  fillOpacity={0.12}
                  stroke="none"
                  activeDot={false}
                  isAnimationActive={false}
                />
              ) : null}
              <Line
                type="linear"
                dataKey="used"
                name={usedLabel}
                stroke="var(--foreground)"
                strokeWidth={data.known ? 2 : 0}
                dot={
                  data.known
                    ? isolatedDot(
                        points.map((p) => p.used),
                        "var(--foreground)",
                      )
                    : { r: 2.5, fill: "var(--foreground)" }
                }
                isAnimationActive={false}
              />
            </ComposedChart>
          </ChartContainer>
        </>
      ) : (
        <p>
          <Trans>No recorded usage in this window.</Trans>
        </p>
      )}
      {!data.known ? (
        <p>
          <Trans>Window bounds unavailable.</Trans>
        </p>
      ) : null}
    </div>
  );
}
