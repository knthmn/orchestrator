import type { QuotaSnapshot, QuotaWindow } from "pi-quota";

import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type { PoolCandidate } from "@/server/models/pools";
import {
  API_ID,
  resolvedModelId,
} from "@/server/vendor/pi-claude-code/model-catalog";

export type PoolLotteryFacts = {
  weight: number;
  recentRequesterCount: number;
  supportedPlan: boolean;
  snapshot?: QuotaSnapshot | undefined;
};

function usedFraction(window: QuotaWindow, now: number): number {
  if (
    window.resetsAt !== undefined &&
    Number.isFinite(window.resetsAt) &&
    window.resetsAt <= now &&
    window.observedAt < window.resetsAt
  ) {
    return 0;
  }
  if (window.status === "exhausted") return 1;
  return window.used === undefined || Number.isNaN(window.used)
    ? 0
    : Math.max(0, Math.min(1, window.used));
}

function appliesToModel(window: QuotaWindow, id: string): boolean {
  const scope = window.scope;
  if (scope === undefined) return true;
  if (scope.feature !== undefined || scope.models === undefined) return false;
  const normalized = id.replace(/\[1m\]$/u, "");
  const family = normalized.startsWith("claude-")
    ? normalized.match(/(?:^|-)(sonnet|opus|haiku|fable)(?:-|$)/u)?.[1]
    : undefined;
  return scope.models.some(
    (model) =>
      model.replace(/\[1m\]$/u, "") === normalized ||
      (family !== undefined && model === family),
  );
}

function nearFull(
  id: string,
  snapshot: QuotaSnapshot | undefined,
  now: number,
): boolean {
  return (snapshot?.windows ?? []).some(
    (window) => appliesToModel(window, id) && usedFraction(window, now) >= 0.9,
  );
}

function quotaFraction(
  snapshot: QuotaSnapshot | undefined,
  now: number,
): number {
  let longest = 0;
  let fraction = 0;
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
    const used = usedFraction(window, now);
    fraction = duration === longest ? Math.max(fraction, used) : used;
    longest = duration;
  }
  return fraction;
}

function logLoadTickets(
  facts: PoolLotteryFacts | undefined,
  logMeanWeight: number,
): number {
  const weight = facts?.weight ?? 1;
  const logWeight = Math.log(weight);
  const count = facts?.recentRequesterCount ?? 0;
  if (count <= 0 || !Number.isFinite(count)) return logWeight;
  const logLoad = Math.log(0.1) + Math.log(count) + logMeanWeight - logWeight;
  const penalty =
    Math.max(0, logLoad) + Math.log1p(Math.exp(-Math.abs(logLoad)));
  return logWeight - penalty;
}

export function chooseByLottery(
  candidates: readonly PoolCandidate[],
  factsMap: ReadonlyMap<ModelConnectionId, PoolLotteryFacts | undefined>,
  random0to1: () => number,
  now: number,
  resolvedClaudeModel?: (
    connectionId: ModelConnectionId,
    id: string,
  ) => string | undefined,
): PoolCandidate {
  const valid = candidates.filter((candidate) => {
    const weight = factsMap.get(candidate.connectionId)?.weight ?? 1;
    return Number.isFinite(weight) && weight > 0;
  });
  const healthy = valid.filter((candidate) => {
    const id =
      candidate.model.api === API_ID
        ? (resolvedClaudeModel?.(candidate.connectionId, candidate.modelId) ??
          resolvedModelId(candidate.modelId))
        : candidate.model.id;
    return !nearFull(id, factsMap.get(candidate.connectionId)?.snapshot, now);
  });
  const available = healthy.length > 0 ? healthy : valid;
  const plans = available.filter(
    (candidate) => factsMap.get(candidate.connectionId)?.supportedPlan === true,
  );
  const retained = plans.length > 0 ? plans : available;
  const groups = new Map<ModelConnectionId, Map<string, PoolCandidate>>();
  for (const candidate of retained) {
    let models = groups.get(candidate.connectionId);
    if (models === undefined) {
      models = new Map();
      groups.set(candidate.connectionId, models);
    }
    if (!models.has(candidate.modelId))
      models.set(candidate.modelId, candidate);
  }
  const connections = [...groups.entries()];
  if (connections.length === 0) throw new Error("No pool candidate");
  const weights = connections.map(([id]) => factsMap.get(id)?.weight ?? 1);
  const maxWeight = weights.reduce((max, weight) => Math.max(max, weight), 0);
  const normalizedSum = weights.reduce(
    (sum, weight) => sum + weight / maxWeight,
    0,
  );
  const logMeanWeight =
    Math.log(maxWeight) + Math.log(normalizedSum / weights.length);
  const loadTickets = connections.map(([id]) =>
    logLoadTickets(factsMap.get(id), logMeanWeight),
  );
  let tickets = connections.map(
    ([id], index) =>
      (loadTickets[index] ?? -Infinity) +
      Math.log1p(-quotaFraction(factsMap.get(id)?.snapshot, now)),
  );
  if (tickets.every((ticket) => ticket === -Infinity)) tickets = loadTickets;
  const maxTicket = tickets.reduce(
    (max, ticket) => Math.max(max, ticket),
    -Infinity,
  );
  const shares = tickets.map((ticket) => Math.exp(ticket - maxTicket));
  const total = shares.reduce((sum, share) => sum + share, 0);
  const draw = random0to1() * total;
  let cumulative = 0;
  let selected = connections.at(-1);
  for (let index = 0; index < connections.length; index++) {
    cumulative += shares[index] ?? 0;
    if (draw < cumulative) {
      selected = connections[index];
      break;
    }
  }
  const models = [...(selected?.[1].values() ?? [])];
  const chosen =
    models[
      Math.min(models.length - 1, Math.floor(random0to1() * models.length))
    ];
  if (chosen === undefined) throw new Error("No pool candidate");
  return chosen;
}
