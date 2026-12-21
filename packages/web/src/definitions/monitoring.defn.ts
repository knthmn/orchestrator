import * as z from "zod";

import { AgentKind, AgentTag } from "@/definitions/agent.defn";

export const MonitoringMetric = z.enum([
  "machine_memory_bytes",
  "machine_cpu_percent",
  "running_machines",
  "active_agents",
  "container_memory_bytes",
  "host_swap_bytes",
  "tokens_output",
  "tokens_input",
  "model_calls",
  "model_errors",
  "model_fallbacks",
  "cost_usd",
]);
export type MonitoringMetric = z.infer<typeof MonitoringMetric>;
export const MonitoringRange = z.union([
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
]);
export type MonitoringRange = z.infer<typeof MonitoringRange>;
export const MonitoringGroup = z.enum([
  "all",
  "scope",
  "tag",
  "kind",
  "model",
  "agent",
]);
export type MonitoringGroup = z.infer<typeof MonitoringGroup>;
export const MonitoringQuery = z.object({
  metric: MonitoringMetric,
  range: MonitoringRange,
  stepSeconds: z
    .number()
    .int()
    .positive()
    .max(365 * 86400)
    .optional(),
  group: MonitoringGroup,
  scopeIds: z.array(z.uuid()).max(500).optional(),
  agentIds: z.array(z.uuid()).max(500).optional(),
  tags: z.array(AgentTag).max(500).optional(),
  kinds: z.array(AgentKind).max(50).optional(),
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
  kind: z.enum(["total", "scope", "model", "tag", "kind", "agent", "other"]),
  scopeId: z.uuid().optional(),
  scopeSlug: z.string().optional(),
  count: z.number().int().nonnegative().optional(),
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
  bands: z.array(
    z.object({
      kind: z.enum(["not_recorded", "off"]),
      from: z.number(),
      to: z.number(),
    }),
  ),
  peak: z.object({ at: z.number(), value: z.number() }).nullable(),
  cachedShare: z.number().min(0).max(1).nullable().optional(),
  freshness: z.object({
    pendingSources: z.number(),
    oldestPendingAt: z.date().nullable(),
    importPending: z.boolean(),
    provisional: z.boolean(),
    droppedGaugeSamples: z.number(),
  }),
});
export type MonitoringDto = z.infer<typeof MonitoringDto>;
export const PLAN_WEEKLY_PAST = 12;
export const PLAN_SHORT_PAST_DAYS = 7;
export function isWeeklyWindow(durationMs: number) {
  return durationMs >= 86_400_000;
}
export const PlanWindowDto = z.object({
  id: z.string(),
  durationMs: z.number().positive(),
  current: z
    .object({
      start: z.number(),
      reset: z.number(),
      used: z.number(),
      at: z.number(),
      earlier: z.object({ at: z.number(), used: z.number() }).nullable(),
      readings: z.array(z.object({ at: z.number(), used: z.number() })),
    })
    .nullable(),
  past: z.array(
    z.object({
      start: z.number(),
      reset: z.number(),
      used: z.number(),
      ranOutAt: z.number().nullable(),
    }),
  ),
});
export type PlanWindowDto = z.infer<typeof PlanWindowDto>;
export const PlanDto = z.object({
  connectionId: z.string(),
  name: z.string(),
  windows: z.array(PlanWindowDto),
});
export type PlanDto = z.infer<typeof PlanDto>;
export const MonitoringPlansDto = z.object({
  now: z.number(),
  plans: z.array(PlanDto),
});
export type MonitoringPlansDto = z.infer<typeof MonitoringPlansDto>;
