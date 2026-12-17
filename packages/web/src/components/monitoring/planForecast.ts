import { isWeeklyWindow } from "@/definitions/monitoring.defn";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const EARLY = 0.25;
const FASTER = 1.4;
const FASTER_MIN_RISE = 0.02;

export type PlanReading = {
  start: number;
  reset: number;
  used: number;
  at: number;
  earlier?: { at: number; used: number } | null;
};

export type PlanForecast =
  | { state: "idle" }
  | {
      state: "early" | "ok" | "runsOut" | "ranOut";
      elapsed: number;
      used: number;
      projected: number;
      runsOutIn: number;
      faster: boolean;
    };

export function planForecast(
  reading: PlanReading | null,
  now: number,
): PlanForecast {
  if (reading === null || reading.reset <= now) return { state: "idle" };
  const { start, reset, used, at } = reading;
  const duration = reset - start;
  const elapsed = Math.min(1, Math.max(0, (now - start) / duration));
  const rate = used / Math.max(at - start, 60_000);
  const rise = reading.earlier == null ? 0 : used - reading.earlier.used;
  const recent =
    reading.earlier == null
      ? 0
      : rise / Math.max(at - reading.earlier.at, 60_000);
  const faster =
    elapsed >= EARLY && rise > FASTER_MIN_RISE && recent >= FASTER * rate;
  const fastest = faster ? recent : rate;
  const runsOutIn =
    fastest > 0
      ? Math.max(0, (1 - used) / fastest - (now - at))
      : Number.POSITIVE_INFINITY;
  const projected = Math.max(used, used + rate * (reset - at));
  const state =
    used >= 1
      ? "ranOut"
      : elapsed < EARLY
        ? "early"
        : runsOutIn < reset - now
          ? "runsOut"
          : "ok";
  return { state, elapsed, used, projected, runsOutIn, faster };
}

export function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return null;
  return sorted.length % 2
    ? (sorted[middle] ?? null)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export type PlanVerdict =
  | { kind: "overused"; ranOut: number; weeks: number }
  | { kind: "underused"; typical: number }
  | null;

const MIN_WEEKS = 4;

export function planVerdict(
  windows: readonly {
    durationMs: number;
    past: readonly { reset: number; used: number; ranOutAt: number | null }[];
  }[],
): PlanVerdict {
  const weekly = windows.filter(
    (window) => isWeeklyWindow(window.durationMs) && window.past.length > 0,
  );
  const distinct = (resets: number[]) =>
    [...resets]
      .sort((a, b) => a - b)
      .filter(
        (reset, index, sorted) =>
          index === 0 || reset - (sorted[index - 1] ?? 0) > DAY,
      ).length;
  const weeks = distinct(
    weekly.flatMap((window) => window.past.map((past) => past.reset)),
  );
  const ranOut = distinct(
    weekly.flatMap((window) =>
      window.past.flatMap((past) =>
        past.ranOutAt === null ? [] : [past.reset],
      ),
    ),
  );
  if (ranOut >= 2) return { kind: "overused", ranOut, weeks };
  if (weeks < MIN_WEEKS) return null;
  const typical = Math.max(
    ...weekly.map((window) => median(window.past.map((p) => p.used)) ?? 0),
  );
  return typical < 0.5 ? { kind: "underused", typical } : null;
}
