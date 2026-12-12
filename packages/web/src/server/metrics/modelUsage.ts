import type { MetricName, Observation, SourcePayload } from "./types";

export type ModelSource = {
  sourceKey: string;
  kind: "model_result";
  at: number;
  payload: SourcePayload;
};

export type ModelUsageIdentity = {
  sessionKey: number;
  entryId: number;
  agentId: string;
  subagent: string | undefined;
};

export function objectValue(
  value: unknown,
): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function label(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.length > 0 &&
    new TextEncoder().encode(value).byteLength <= 256 &&
    !value.includes("\u0000")
    ? value
    : undefined;
}

const usageFields = [
  ["tokens_input", "input"],
  ["tokens_output", "output"],
  ["tokens_cache_read", "cacheRead"],
  ["tokens_cache_write", "cacheWrite"],
  ["cost_usd", "total"],
] as const satisfies readonly (readonly [MetricName, string])[];

export function extractModelUsage(
  entry: unknown,
  identity: ModelUsageIdentity,
  now = Date.now(),
  onSkipped?: (
    reason: "missing_timestamp" | "outside_retention" | "invalid_timestamp",
  ) => void,
): ModelSource[] {
  const messages = objectValue(entry)?.["model"];
  if (!Array.isArray(messages)) return [];
  return messages.flatMap((value: unknown, index): ModelSource[] => {
    const message = objectValue(value);
    if (message?.["role"] !== "assistant") return [];
    const at = message["timestamp"];
    if (
      typeof at !== "number" ||
      !Number.isSafeInteger(at) ||
      Math.abs(at) > 8.64e15 ||
      at > now
    ) {
      onSkipped?.(at === undefined ? "missing_timestamp" : "invalid_timestamp");
      return [];
    }
    if (at <= now - 365 * 86400000) {
      onSkipped?.("outside_retention");
      return [];
    }
    const sourceKey = `durable:${identity.sessionKey}:${identity.entryId}:${index}`;
    const connection = label(message["provider"]);
    const model = label(message["model"]);
    const subagent = identity.subagent === "" ? "" : label(identity.subagent);
    const labels = {
      ...(connection === undefined ? {} : { connection }),
      ...(model === undefined ? {} : { model }),
      ...(subagent === undefined ? {} : { subagent }),
    };
    const base = { agentId: identity.agentId, labels, at, sourceKey };
    const observations: Observation[] = [
      { ...base, metric: "model_calls", value: 1 },
      {
        ...base,
        metric: "model_errors",
        value: message["stopReason"] === "error" ? 1 : 0,
      },
    ];
    const usage = objectValue(message["usage"]);
    for (const [metric, field] of usageFields) {
      const amount =
        metric === "cost_usd"
          ? objectValue(usage?.["cost"])?.[field]
          : usage?.[field];
      const valid =
        typeof amount === "number" &&
        Number.isFinite(amount) &&
        amount >= 0 &&
        (metric === "cost_usd" || Number.isSafeInteger(amount));
      observations.push({
        ...base,
        metric,
        ...(valid ? { value: amount } : {}),
        coverage: valid ? "unknown" : "missing",
      });
    }
    return [
      {
        sourceKey,
        kind: "model_result",
        at,
        payload: { version: 1, observations },
      },
    ];
  });
}
