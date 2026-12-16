import * as z from "zod";

export const MonitoringMetric = z.enum([
  "machine_memory_bytes",
  "machine_cpu_percent",
  "running_machines",
  "container_memory_bytes",
  "host_swap_bytes",
  "tokens_output",
  "model_calls",
  "model_errors",
  "model_fallbacks",
  "cost_usd",
  "quota_used",
]);
export type MonitoringMetric = z.infer<typeof MonitoringMetric>;
export const MonitoringGroup = z.enum(["all", "scope", "tag", "model"]);
export type MonitoringGroup = z.infer<typeof MonitoringGroup>;
export const MonitoringQuery = z.object({
  metric: MonitoringMetric,
  range: z.union([
    z.enum(["1h", "24h", "7d", "30d"]),
    z
      .object({
        from: z.number().int().nonnegative(),
        to: z.number().int().nonnegative(),
      })
      .refine(
        (range) =>
          range.from < range.to && range.to - range.from <= 366 * 86400_000,
      ),
  ]),
  stepSeconds: z
    .number()
    .int()
    .positive()
    .max(365 * 86400)
    .optional(),
  group: MonitoringGroup,
  scopeIds: z.array(z.uuid()).max(500).optional(),
  agentIds: z.array(z.uuid()).max(500).optional(),
});
export type MonitoringQuery = z.infer<typeof MonitoringQuery>;
export const MonitoringPointDto = z.object({
  at: z.number(),
  end: z.number(),
  elapsedSeconds: z.number(),
  partial: z.boolean(),
  value: z.number().nullable(),
  amount: z.number().nullable(),
  reportedCount: z.number(),
  missingCount: z.number(),
  unknownCoverageCount: z.number(),
});
export type MonitoringPointDto = z.infer<typeof MonitoringPointDto>;
export const MonitoringSeriesDto = z.object({
  key: z.string(),
  name: z.string(),
  kind: z.enum(["total", "scope", "model", "tag", "other", "quota"]),
  scopeId: z.uuid().optional(),
  scopeSlug: z.string().optional(),
  points: z.array(MonitoringPointDto),
});
export type MonitoringSeriesDto = z.infer<typeof MonitoringSeriesDto>;
export const MonitoringDto = z.object({
  current: z.number().nullable().optional(),
  machineOff: z.boolean().optional(),
  metric: MonitoringMetric,
  system: z.boolean(),
  overlapping: z.boolean(),
  resolutionSeconds: z.number(),
  stepSeconds: z.number(),
  effectiveFrom: z.number(),
  effectiveTo: z.number(),
  availableFrom: z.number(),
  truncated: z.boolean(),
  overall: z.array(MonitoringPointDto).optional(),
  series: z.array(MonitoringSeriesDto),
  freshness: z.object({
    pendingSources: z.number(),
    oldestPendingAt: z.date().nullable(),
    importPending: z.boolean(),
    provisional: z.boolean(),
    droppedGaugeSamples: z.number(),
  }),
});
export type MonitoringDto = z.infer<typeof MonitoringDto>;
