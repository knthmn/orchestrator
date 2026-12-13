import * as z from "zod";

import { ModelConnectionId } from "@/definitions/modelConnection.defn";

export const QuotaWindowDto = z.object({
  id: z.string(),
  used: z.number().min(0).max(1).nullable(),
  durationMs: z.number().positive().nullable(),
  resetsAt: z.iso.datetime().nullable(),
  status: z.enum(["ok", "warning", "exhausted"]).nullable(),
});
export type QuotaWindowDto = z.infer<typeof QuotaWindowDto>;

export const ExtraUsageDto = z.object({
  enabled: z.boolean(),
  used: z.number().nullable(),
  limit: z.number().nullable(),
});
export type ExtraUsageDto = z.infer<typeof ExtraUsageDto>;

export const ConnectionQuotaDto = z.object({
  connectionId: ModelConnectionId,
  generation: z.string().optional(),
  windows: z.array(QuotaWindowDto),
  extraUsage: ExtraUsageDto.nullable(),
  observedAt: z.iso.datetime().nullable(),
});
export type ConnectionQuotaDto = z.infer<typeof ConnectionQuotaDto>;

export const ModelQuotaListDto = z.object({
  quotas: z.array(ConnectionQuotaDto),
});
export type ModelQuotaListDto = z.infer<typeof ModelQuotaListDto>;

export const QuotaHistoryInput = z.object({
  connectionId: ModelConnectionId,
  window: z.string().min(1).max(256),
  generation: z.string().max(64).nullable(),
  reset: z.iso.datetime().nullable(),
});
export type QuotaHistoryInput = z.infer<typeof QuotaHistoryInput>;
export const QuotaHistoryDto = z.object({
  start: z.number(),
  end: z.number(),
  known: z.boolean(),
  points: z.array(z.object({ at: z.number(), used: z.number().nullable() })),
});
export type QuotaHistoryDto = z.infer<typeof QuotaHistoryDto>;
