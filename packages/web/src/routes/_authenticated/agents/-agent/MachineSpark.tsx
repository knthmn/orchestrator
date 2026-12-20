import { useLingui } from "@lingui/react/macro";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { MetricGraph } from "@/components/monitoring/MetricGraph";
import type { MonitoringDto } from "@/definitions/monitoring.defn";
import { orpc } from "@/lib/orpc";

export type MachineMetric = "machine_cpu_percent" | "machine_memory_bytes";

const SPARK_REFRESH_MS = 60_000;

export function useMachineSparks(metric: MachineMetric, agentIds: string[]) {
  const ids = agentIds.toSorted();
  const query = useQuery({
    ...orpc.monitoring.read.queryOptions({
      input: {
        metric,
        agentIds: ids,
        group: "agent",
        range: "1h",
        stepSeconds: 60,
      },
    }),
    enabled: ids.length > 0,
    refetchInterval: SPARK_REFRESH_MS,
    placeholderData: keepPreviousData,
  });
  const data = query.data;
  const byAgent = useMemo(() => {
    const result = new Map<string, MonitoringDto>();
    if (data === undefined) return result;
    for (const series of data.series)
      result.set(series.key, {
        ...data,
        series: [{ ...series, kind: "total" }],
        peak: null,
      });
    return result;
  }, [data]);
  return { byAgent, failed: query.isError && data === undefined };
}

export function MachineSpark({
  data,
  max,
  failed = false,
  className,
}: {
  data: MonitoringDto | undefined;
  max: number | undefined;
  failed?: boolean;
  className: string;
}) {
  const { t } = useLingui();
  if (failed)
    return (
      <span
        role="img"
        aria-label={t`Chart unavailable`}
        className={`flex items-center justify-center text-muted-foreground ${className}`}
      >
        –
      </span>
    );
  return data === undefined ? (
    <span aria-hidden className={`block rounded-sm bg-muted ${className}`} />
  ) : (
    <MetricGraph
      data={data}
      compact
      agent
      chartOnly
      max={max}
      compactClassName={className}
    />
  );
}
