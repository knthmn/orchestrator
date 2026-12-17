import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { MonitoringMetric } from "@/definitions/monitoring.defn";

export const metricTitles = {
  machine_memory_bytes: msg`Machine memory`,
  machine_cpu_percent: msg`Busy machines`,
  running_machines: msg`Running machines`,
  active_agents: msg`Working agents`,
  container_memory_bytes: msg`App memory`,
  host_swap_bytes: msg`Host swap`,
  tokens_output: msg`Output tokens per hour`,
  tokens_input: msg`Input tokens per hour`,
  model_calls: msg`Model calls per hour`,
  model_errors: msg`Model errors per hour`,
  model_fallbacks: msg`Fallbacks per hour`,
  cost_usd: msg`List-price cost per hour`,
} as const;
export const metricHints: Partial<Record<MonitoringMetric, MessageDescriptor>> =
  {
    running_machines: msg`Agent machines switched on, idle or not.`,
    machine_cpu_percent: msg`CPU use added up across machines. 1.5 means one and a half machines at full CPU.`,
    active_agents: msg`Agents in the middle of a turn.`,
  };
export const countMetric = (metric: MonitoringMetric) =>
  [
    "running_machines",
    "active_agents",
    "model_calls",
    "model_errors",
    "model_fallbacks",
  ].includes(metric);
export const counterMetric = (metric: MonitoringMetric) =>
  [
    "tokens_output",
    "tokens_input",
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
  if (metric === "machine_cpu_percent" && agent)
    return format(value, { style: "percent" });
  if (metric === "tokens_output" || metric === "tokens_input")
    return format(value, {
      notation: "compact",
      maximumFractionDigits: 1,
    });
  if (metric === "cost_usd")
    return format(value, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    });
  return format(value);
}
