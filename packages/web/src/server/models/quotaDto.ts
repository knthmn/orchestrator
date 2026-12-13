import type { QuotaSnapshot } from "pi-quota";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { ConnectionQuotaDto } from "@/definitions/modelQuota.defn";

const OVERAGE_WINDOW = "overage";
const EXTRA_USAGE_BALANCE = "extra_usage";

export function isoTime(ms: number | undefined): string | null {
  if (ms === undefined || !Number.isSafeInteger(ms)) return null;
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function quotaDto(
  connectionId: ModelConnectionId,
  snapshot: QuotaSnapshot | undefined,
  now: number,
  expiredUsage: 0 | null = 0,
): ConnectionQuotaDto {
  const windows = (snapshot?.windows ?? [])
    .filter(
      (window) =>
        window.id !== OVERAGE_WINDOW && window.kind !== "token-bucket",
    )
    .map((window) => {
      const resetAt = window.resetsAt;
      const reset = resetAt !== undefined && resetAt <= now;
      const expired =
        reset && (expiredUsage === 0 || window.observedAt < resetAt);
      return {
        id: window.id,
        used: expired ? expiredUsage : (window.used ?? null),
        durationMs: positiveDuration(window.durationMs),
        resetsAt: reset ? null : isoTime(window.resetsAt),
        status: expired ? null : (window.status ?? null),
      };
    });
  const overage = snapshot?.windows.find(
    (window) => window.id === OVERAGE_WINDOW,
  );
  const balance = snapshot?.balances?.find(
    (item) => item.id === EXTRA_USAGE_BALANCE,
  );
  return {
    connectionId,
    windows,
    extraUsage:
      balance === undefined && overage === undefined
        ? null
        : {
            enabled: balance?.enabled ?? overage?.enforced ?? false,
            used: balance?.used ?? null,
            limit: balance?.limit ?? null,
          },
    observedAt: isoTime(snapshot?.observedAt),
  };
}

export function positiveDuration(value: number | undefined) {
  return value !== undefined && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}
