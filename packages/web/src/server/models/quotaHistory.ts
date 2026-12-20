import { randomUUID } from "node:crypto";

import type { QuotaObservation } from "pi-quota";

import type { MetricsService } from "@/server/services/MetricsService";

import { isoTime } from "./quotaDto";

const eventIds = new WeakMap<QuotaObservation, string>();

export function accountKey(
  id: string,
  generation: string | null | undefined,
): string {
  return generation == null ? id : `${id}:${generation}`;
}

export function recordQuota(
  metrics: MetricsService,
  connection: string,
  account: string,
  observation: QuotaObservation,
) {
  for (const w of observation.windows) {
    if (
      w.kind === "token-bucket" ||
      w.id === "overage" ||
      !w.id ||
      w.id.includes("\0") ||
      Buffer.byteLength(w.id) > 256 ||
      w.used === undefined ||
      !Number.isFinite(w.used) ||
      w.used < 0 ||
      w.used > 1 ||
      !Number.isSafeInteger(w.observedAt) ||
      w.observedAt < 0 ||
      w.observedAt > Date.now()
    )
      continue;
    const eventId = eventIds.get(observation) ?? randomUUID();
    eventIds.set(observation, eventId);
    const reset =
      isoTime(w.resetsAt) !== null &&
      w.resetsAt !== undefined &&
      w.resetsAt > w.observedAt
        ? w.resetsAt
        : 0;
    metrics.recordGauge({
      metric: "quota_used",
      at: w.observedAt,
      value: w.used,
      labels: { connection, window: w.id },
      sourceKey: `quota:${account}|${reset}|${eventId}:${w.id}`,
    });
  }
}
