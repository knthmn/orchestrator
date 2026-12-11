import type { QuotaSnapshot, QuotaWindow } from "pi-quota";

import type { PoolCandidate } from "@/server/models/pools";
import {
  API_ID,
  resolvedModelId,
} from "@/server/vendor/pi-claude-code/model-catalog";

export type PoolLotteryFacts = {
  supportedPlan: boolean;
  snapshot?: QuotaSnapshot | undefined;
  weight: number;
  activeCount: number;
};

function usedFraction(window: QuotaWindow, now: number): number {
  if (window.resetsAt !== undefined && window.resetsAt <= now) return 0;
  if (window.status === "exhausted") return 1;
  const used = window.used ?? 0;
  return Number.isNaN(used) ? 0 : Math.min(1, Math.max(0, used));
}

function matchesModelScope(candidate: PoolCandidate, scope: string): boolean {
  if (scope === candidate.modelId) return true;
  const api = candidate.model.api;
  if (api !== API_ID && api !== "anthropic-messages") return false;
  const id =
    api === API_ID ? resolvedModelId(candidate.modelId) : candidate.modelId;
  if (scope === id) return true;
  const family =
    /^claude-(?:\d+(?:-\d+)*-)?(opus|sonnet|haiku|fable)(?:-|$)/u.exec(id)?.[1];
  return family !== undefined && scope === family;
}

function nearLimit(
  candidate: PoolCandidate,
  snapshot: QuotaSnapshot | undefined,
  now: number,
): boolean {
  return (snapshot?.windows ?? []).some(
    (window) =>
      window.scope?.feature === undefined &&
      (window.scope?.models === undefined ||
        window.scope.models.some((scope) =>
          matchesModelScope(candidate, scope),
        )) &&
      usedFraction(window, now) >= 0.9,
  );
}

function remainingQuota(
  snapshot: QuotaSnapshot | undefined,
  now: number,
): number {
  let longest = 0;
  let used = 0;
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
    const fraction = usedFraction(window, now);
    used = duration === longest ? Math.max(used, fraction) : fraction;
    longest = duration;
  }
  return 1 - used;
}

function logSum(values: readonly number[]): number {
  const max = Math.max(...values);
  return (
    max +
    Math.log(values.reduce((sum, value) => sum + Math.exp(value - max), 0))
  );
}

function logLoadDiscount(
  logWeight: number,
  logMean: number,
  active: number,
): number {
  if (active === 0) return 0;
  const load = Math.log(0.1) + Math.log(active) + logMean - logWeight;
  return Math.max(0, load) + Math.log1p(Math.exp(-Math.abs(load)));
}

export function chooseByLottery(
  candidates: readonly PoolCandidate[],
  facts: ReadonlyMap<string, PoolLotteryFacts>,
  random: () => number,
  now: number,
): PoolCandidate {
  if (candidates.length === 0) throw new Error("No candidate to choose from");
  const getFacts = (candidate: PoolCandidate): PoolLotteryFacts => {
    const value = facts.get(candidate.connectionId);
    if (value === undefined)
      throw new Error("Missing connection lottery facts");
    if (!Number.isFinite(value.weight) || value.weight <= 0) {
      throw new Error("Connection weight must be positive and finite");
    }
    if (!Number.isFinite(value.activeCount) || value.activeCount < 0) {
      throw new Error("Active count must be nonnegative and finite");
    }
    return value;
  };
  const healthy = candidates.filter(
    (candidate) => !nearLimit(candidate, getFacts(candidate).snapshot, now),
  );
  const retained = healthy.length > 0 ? healthy : candidates;
  const plans = retained.filter(
    (candidate) => getFacts(candidate).supportedPlan,
  );
  const eligible = plans.length > 0 ? plans : retained;
  const connections = new Map<
    string,
    { models: PoolCandidate[]; facts: PoolLotteryFacts }
  >();
  for (const candidate of eligible) {
    const group = connections.get(candidate.connectionId);
    if (group === undefined) {
      connections.set(candidate.connectionId, {
        models: [candidate],
        facts: getFacts(candidate),
      });
    } else {
      group.models.push(candidate);
    }
  }
  const groups = [...connections.values()].map((group) => ({
    ...group,
    logWeight: Math.log(group.facts.weight),
    remaining: remainingQuota(group.facts.snapshot, now),
  }));
  const logMean =
    logSum(groups.map((group) => group.logWeight)) - Math.log(groups.length);
  const depleted = groups.every((group) => group.remaining === 0);
  const tickets = groups.map((group) => ({
    models: group.models,
    logTicket:
      group.logWeight +
      (depleted ? 0 : Math.log(group.remaining)) -
      logLoadDiscount(group.logWeight, logMean, group.facts.activeCount),
  }));
  const max = Math.max(...tickets.map((group) => group.logTicket));
  const scaled = tickets.map((group) => ({
    models: group.models,
    ticket: Math.exp(group.logTicket - max),
  }));
  let target = random() * scaled.reduce((sum, group) => sum + group.ticket, 0);
  let selected = scaled.at(-1);
  for (const group of scaled) {
    if (target < group.ticket) {
      selected = group;
      break;
    }
    target -= group.ticket;
  }
  const models = selected?.models ?? [];
  const chosen = models[Math.floor(random() * models.length)];
  if (chosen === undefined) throw new Error("No candidate to choose from");
  return chosen;
}
