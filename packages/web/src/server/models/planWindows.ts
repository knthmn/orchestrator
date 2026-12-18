import {
  isWeeklyWindow,
  PLAN_SHORT_PAST_DAYS,
  PLAN_WEEKLY_PAST,
  type MonitoringPlansDto,
  type PlanWindowDto,
} from "@/definitions/monitoring.defn";
import type { MetricsPoint } from "@/server/services/MetricsService";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SHORT_PAST_MS = PLAN_SHORT_PAST_DAYS * DAY;
const FULL = 0.995;

type Point = Pick<MetricsPoint, "value" | "lastAt" | "lastSourceKey">;
type Reading = { at: number; used: number; reset: number; owner: string };
type Run = {
  owner: string;
  start: number;
  reset: number;
  readings: Reading[];
};

export function windowDuration(id: string): number | null {
  const match =
    /^(\d+(?:\.\d+)?)([mhd])(?::|$)/.exec(id) ??
    /:(\d+(?:\.\d+)?)([mhd])$/.exec(id);
  if (!match) return null;
  const unit = { m: 60_000, h: HOUR, d: DAY }[match[2] as "m" | "h" | "d"];
  return Number(match[1]) * unit;
}

function readings(points: readonly Point[]): Reading[] {
  return points.flatMap((point) => {
    const [owner = "", resetText] = point.lastSourceKey?.split("|", 3) ?? [];
    const reset = Number(resetText);
    return point.value === null ||
      point.lastAt === null ||
      !Number.isSafeInteger(reset) ||
      reset <= 0
      ? []
      : [{ at: point.lastAt, used: point.value, reset, owner }];
  });
}

function runs(list: Reading[], durationMs: number): Run[] {
  const tolerance = Math.max(60_000, 0.01 * durationMs);
  const found: Run[] = [];
  for (const reading of [...list].sort((a, b) => a.at - b.at)) {
    const run = found.find(
      (r) =>
        r.owner === reading.owner &&
        Math.abs(r.reset - reading.reset) <= tolerance,
    );
    if (run === undefined)
      found.push({
        owner: reading.owner,
        start: reading.reset - durationMs,
        reset: reading.reset,
        readings: [reading],
      });
    else {
      run.reset = reading.reset;
      run.start = reading.reset - durationMs;
      run.readings.push(reading);
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

export function planWindow(
  id: string,
  durationMs: number,
  points: readonly Point[],
  now: number,
  account?: string,
): PlanWindowDto {
  const all = runs(readings(points), durationMs);
  const short = !isWeeklyWindow(durationMs);
  const newest = all
    .filter((run) => account === undefined || run.owner === `quota:${account}`)
    .flatMap((run) => run.readings.map((reading) => ({ run, at: reading.at })))
    .reduce<{ run: Run; at: number } | undefined>(
      (best, item) => (best === undefined || item.at > best.at ? item : best),
      undefined,
    )?.run;
  const live =
    newest !== undefined && newest.reset > now && newest.start <= now
      ? newest
      : undefined;
  const from = short
    ? now - SHORT_PAST_MS
    : (live?.start ?? now) - PLAN_WEEKLY_PAST * durationMs;
  const past = all
    .filter((run) => run.reset <= now && run.reset > from)
    .map((run) => ({
      start: run.start,
      reset: run.reset,
      used: run.readings.at(-1)?.used ?? 0,
      ranOutAt: run.readings.find((r) => r.used >= FULL)?.at ?? null,
    }));
  const last = live?.readings.at(-1);
  const earlier =
    last === undefined
      ? undefined
      : live?.readings.findLast(
          (r) => r.at <= last.at - HOUR && r.at > last.at - 2 * HOUR,
        );
  return {
    id,
    durationMs,
    current:
      live === undefined || last === undefined
        ? null
        : {
            start: live.start,
            reset: live.reset,
            used: last.used,
            at: last.at,
            earlier:
              earlier === undefined
                ? null
                : { at: earlier.at, used: earlier.used },
            readings: [
              ...new Map(
                live.readings.map((r) => [r.at, { at: r.at, used: r.used }]),
              ).values(),
            ].sort((a, b) => a.at - b.at),
          },
    past,
  };
}

export function sortPlans(plans: MonitoringPlansDto["plans"]) {
  return plans
    .map((plan) => ({
      ...plan,
      windows: [...plan.windows].sort(
        (a, b) => a.durationMs - b.durationMs || a.id.localeCompare(b.id),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
