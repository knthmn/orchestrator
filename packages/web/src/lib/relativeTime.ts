const MINUTE_S = 60;
const HOUR_S = 3600;
const DAY_S = 86_400;
const MONTH_S = 30 * DAY_S;

export function formatRelative(locale: string, deltaMs: number): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const seconds = Math.round(deltaMs / 1000);
  const abs = Math.abs(seconds);
  if (abs < MINUTE_S) return format.format(0, "minute");
  if (abs < HOUR_S)
    return format.format(Math.round(seconds / MINUTE_S), "minute");
  if (abs < DAY_S) return format.format(Math.round(seconds / HOUR_S), "hour");
  if (abs < MONTH_S) return format.format(Math.round(seconds / DAY_S), "day");
  return format.format(Math.round(seconds / MONTH_S), "month");
}
