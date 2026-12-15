const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const steps = [
  5 * 60_000,
  15 * 60_000,
  30 * 60_000,
  HOUR,
  3 * HOUR,
  6 * HOUR,
  12 * HOUR,
  DAY,
  2 * DAY,
  7 * DAY,
];

export function timeTicks(from: number, to: number, count = 5) {
  const span = to - from;
  if (span <= 0) return [];
  const step = steps.find((s) => span / s <= count) ?? 30 * DAY;
  const offset = new Date(from).getTimezoneOffset() * 60_000;
  const first = Math.ceil((from - offset) / step) * step + offset;
  const ticks: number[] = [];
  for (let at = first; at <= to; at += step)
    if ((at - from) / span >= 0.06 && (to - at) / span >= 0.06) ticks.push(at);
  return ticks;
}

export function longRange(from: number, to: number) {
  return to - from > 2 * DAY;
}
