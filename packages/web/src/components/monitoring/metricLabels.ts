import { msg } from "@lingui/core/macro";

import type { MonitoringMetric } from "@/definitions/monitoring.defn";

export const metricTitles = {
  machine_memory_bytes: msg`Machine memory`,
  machine_cpu_percent: msg`Busy machines`,
  running_machines: msg`Running machines`,
  container_memory_bytes: msg`App memory`,
  host_swap_bytes: msg`Host swap`,
  tokens_output: msg`Output tokens per minute`,
  model_calls: msg`Model calls per hour`,
  model_errors: msg`Model errors per hour`,
  model_fallbacks: msg`Fallbacks per hour`,
  cost_usd: msg`List-price cost per hour`,
  quota_used: msg`Quota used`,
} as const;
export const counterMetric = (metric: MonitoringMetric) =>
  [
    "tokens_output",
    "model_calls",
    "model_errors",
    "model_fallbacks",
    "cost_usd",
  ].includes(metric);
export function formatMetric(
  value: number,
  metric: MonitoringMetric,
  locale: string,
  agent = false,
) {
  const format = (n: number, options: Intl.NumberFormatOptions = {}) =>
    new Intl.NumberFormat(locale, {
      maximumFractionDigits: 2,
      ...options,
    }).format(n);
  if (metric.endsWith("_bytes"))
    return value >= 1024 ** 3
      ? `${format(value / 1024 ** 3)} GiB`
      : value >= 1024 ** 2
        ? `${format(value / 1024 ** 2)} MiB`
        : value >= 1024
          ? `${format(value / 1024)} KiB`
          : `${format(value)} B`;
  if (metric === "quota_used" || (metric === "machine_cpu_percent" && agent))
    return format(metric === "quota_used" ? value / 100 : value, {
      style: "percent",
    });
  if (metric === "cost_usd")
    return format(value, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    });
  return format(value);
}
