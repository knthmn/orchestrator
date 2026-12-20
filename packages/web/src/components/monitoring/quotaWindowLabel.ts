import { useLingui } from "@lingui/react/macro";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

function windowName(id: string): { period: string; scope?: string } {
  const claudeScope = /^7d:(.+)$/.exec(id)?.[1];
  const codexScope = /^(.+):(\d+(?:\.\d+)?[mhd])$/.exec(id);
  const scope = claudeScope ?? codexScope?.[1];
  const period = claudeScope === undefined ? (codexScope?.[2] ?? id) : "7d";
  if (scope === undefined) return { period };
  return {
    period,
    scope: scope
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" "),
  };
}

export function useQuotaWindowLabel() {
  const { t, i18n } = useLingui();
  const duration = (ms: number) => {
    const unit = (value: number, kind: "minute" | "hour" | "day") =>
      new Intl.NumberFormat(i18n.locale, {
        style: "unit",
        unit: kind,
        unitDisplay: "short",
      }).format(value);
    if (ms >= 2 * DAY_MS) return unit(Math.round(ms / DAY_MS), "day");
    if (ms >= HOUR_MS) return unit(Math.round(ms / HOUR_MS), "hour");
    return unit(Math.max(1, Math.round(ms / 60_000)), "minute");
  };
  return (id: string, durationMs: number | null) => {
    const { period, scope } = windowName(id);
    const periodLabel =
      period === "5h"
        ? t`5-hour`
        : period === "7d"
          ? t`Weekly`
          : durationMs === null
            ? period
            : duration(durationMs);
    return scope === undefined ? periodLabel : t`${periodLabel}, ${scope}`;
  };
}
