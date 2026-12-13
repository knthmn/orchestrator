import { randomUUID } from "node:crypto";

import type { QuotaObservation, QuotaWindow } from "pi-quota";

import type { QuotaHistoryDto } from "@/definitions/modelQuota.defn";
import type { MetricsService } from "@/server/services/MetricsService";
import { monitoringStep } from "@/server/services/MonitoringService";

import { isoTime, positiveDuration } from "./quotaDto";

const eventIds = new WeakMap<QuotaObservation, string>();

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

export async function readQuotaHistory(
  metrics: MetricsService,
  connection: string,
  window: QuotaWindow | undefined,
  account: string,
  now: number,
): Promise<QuotaHistoryDto> {
  const reset =
    isoTime(window?.resetsAt) === null ? undefined : window?.resetsAt;
  const duration = positiveDuration(window?.durationMs);
  const known =
    reset !== undefined &&
    reset > now &&
    duration !== null &&
    reset - duration >= 0 &&
    reset - duration <= now;
  const start = known ? reset - duration : now - 86_400_000;
  const end = known ? reset : now;
  const from = Math.max(start, reset !== undefined && reset <= now ? reset : 0);
  const result: QuotaHistoryDto = { start, end, known, points: [] };
  if (!window || now <= from) return result;
  const read = await metrics.read(
    {
      metric: "quota_used",
      from,
      to: now,
      stepSeconds: monitoringStep(from, now, now),
      labelFilters: { connection, window: window.id },
      groupBy: "total",
      aggregation: "last",
    },
    now,
  );
  if (read.isErr()) throw new Error("Quota history could not be read");
  result.points = (read.value.groups[0]?.points ?? []).flatMap((p) => {
    const at = p.lastAt ?? p.at;
    const [owner, expires] = p.lastSourceKey?.split("|", 2) ?? [];
    const current =
      owner === `quota:${account}` &&
      (expires === "0" || Number(expires) > now);
    return at >= from && at <= now
      ? [
          {
            at,
            used: p.value === null || !current ? null : p.value * 100,
          },
        ]
      : [];
  });
  return result;
}
