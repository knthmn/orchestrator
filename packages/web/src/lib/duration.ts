const SECOND = 1000;
const MINUTE = 60 * SECOND;

function unit(
  locale: string,
  value: number,
  kind: "second" | "minute" | "hour",
): string {
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: kind,
    unitDisplay: "short",
  }).format(value);
}

export function formatDuration(locale: string, ms: number): string {
  if (ms < MINUTE)
    return unit(locale, Math.max(0, Math.round(ms / SECOND)), "second");
  const minutes = Math.round(ms / MINUTE);
  if (minutes < 60) return unit(locale, minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? unit(locale, hours, "hour")
    : `${unit(locale, hours, "hour")} ${unit(locale, rest, "minute")}`;
}
