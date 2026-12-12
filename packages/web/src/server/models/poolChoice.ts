import type { QuotaSnapshot, QuotaWindow } from "pi-quota";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { PoolCandidate } from "@/server/models/pools";

function windowUtilization(window: QuotaWindow, now: number): number {
  const reset = window.resetsAt;
  if (
    reset !== undefined &&
    Number.isFinite(reset) &&
    reset <= now &&
    window.observedAt < reset
  ) {
    return 0;
  }
  const used =
    window.used === undefined || Number.isNaN(window.used)
      ? 0
      : Math.max(0, Math.min(1, window.used));
  if (window.status === "exhausted" || used >= 1) return Infinity;
  if (
    reset === undefined ||
    !Number.isFinite(reset) ||
    reset <= now ||
    window.durationMs === undefined
  ) {
    return used;
  }
  const elapsed = Math.max(
    0,
    Math.min(1, 1 - (reset - now) / window.durationMs),
  );
  if (used === 0) return 0;
  return Math.min(Number.MAX_VALUE, used / elapsed);
}

function connectionUtilization(
  snapshot: QuotaSnapshot | undefined,
  now: number,
): number {
  let longest = 0;
  let score = 0;
  for (const window of snapshot?.windows ?? []) {
    const duration = window.durationMs;
    if (
      window.scope !== undefined ||
      duration === undefined ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration < longest
    ) {
      continue;
    }
    const utilization = windowUtilization(window, now);
    score = duration === longest ? Math.max(score, utilization) : utilization;
    longest = duration;
  }
  return score;
}

export function chooseByUtilization(
  candidates: readonly PoolCandidate[],
  quotasMap: ReadonlyMap<
    ModelConnectionId,
    { snapshot?: QuotaSnapshot | undefined } | undefined
  >,
  randomIndex: (count: number) => number,
  now: number,
): PoolCandidate {
  const plans = candidates.filter(
    (candidate) => quotasMap.get(candidate.connectionId) !== undefined,
  );
  let choices: readonly PoolCandidate[] = candidates;
  if (plans.length > 0) {
    let lowest = Infinity;
    const best: PoolCandidate[] = [];
    for (const candidate of plans) {
      const score = connectionUtilization(
        quotasMap.get(candidate.connectionId)?.snapshot,
        now,
      );
      if (score < lowest) {
        lowest = score;
        best.length = 0;
      }
      if (score === lowest) best.push(candidate);
    }
    choices = best;
  }
  const chosen = choices[randomIndex(choices.length)];
  if (chosen === undefined) throw new Error("No pool candidate");
  return chosen;
}
