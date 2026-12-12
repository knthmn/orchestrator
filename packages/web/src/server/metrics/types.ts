export type MetricKind = "gauge" | "counter";
export type Coverage = "reported" | "missing" | "unknown";
export type MetricLabels = Record<string, string>;

type MetricDefinition = {
  kind: MetricKind;
  unit: "bytes" | "percent" | "count" | "tokens" | "usd" | "fraction";
  labels: readonly string[];
};

const modelLabels = ["model", "connection", "subagent"] as const;

export const METRIC_REGISTRY = {
  machine_memory_bytes: { kind: "gauge", unit: "bytes", labels: [] },
  machine_cpu_percent: { kind: "gauge", unit: "percent", labels: [] },
  container_memory_bytes: { kind: "gauge", unit: "bytes", labels: [] },
  host_swap_bytes: { kind: "gauge", unit: "bytes", labels: [] },
  running_machines: { kind: "gauge", unit: "count", labels: [] },
  active_agents: { kind: "gauge", unit: "count", labels: [] },
  tokens_input: { kind: "counter", unit: "tokens", labels: modelLabels },
  tokens_output: { kind: "counter", unit: "tokens", labels: modelLabels },
  tokens_cache_read: { kind: "counter", unit: "tokens", labels: modelLabels },
  tokens_cache_write: { kind: "counter", unit: "tokens", labels: modelLabels },
  cost_usd: { kind: "counter", unit: "usd", labels: modelLabels },
  model_calls: { kind: "counter", unit: "count", labels: modelLabels },
  model_errors: { kind: "counter", unit: "count", labels: modelLabels },
  quota_used: {
    kind: "gauge",
    unit: "fraction",
    labels: ["connection", "window"],
  },
  model_fallbacks: { kind: "counter", unit: "count", labels: modelLabels },
} as const satisfies Record<string, MetricDefinition>;

export type MetricName = keyof typeof METRIC_REGISTRY;

export type Observation = {
  metric: MetricName;
  agentId?: string;
  labels: MetricLabels;
  at: number;
  value?: number;
  coverage?: Coverage;
  sourceKey: string;
};

export type SourcePayload = { version: 1; observations: Observation[] };

export const MAX_LABEL_LENGTH = 256;
export const MAX_SOURCE_KEY_LENGTH = 512;

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateObservation(input: unknown): Observation {
  if (
    !record(input) ||
    typeof input["metric"] !== "string" ||
    !Object.hasOwn(METRIC_REGISTRY, input["metric"])
  ) {
    throw new Error("Invalid metric");
  }
  const metric = input["metric"] as MetricName;
  const definition: MetricDefinition = METRIC_REGISTRY[metric];
  if (!record(input["labels"])) throw new Error("Invalid metric labels");
  const labels: MetricLabels = {};
  for (const [key, value] of Object.entries(input["labels"])) {
    if (
      !definition.labels.includes(key) ||
      typeof value !== "string" ||
      new TextEncoder().encode(value).byteLength > MAX_LABEL_LENGTH ||
      value.includes("\u0000") ||
      (value === "" && key !== "subagent")
    ) {
      throw new Error("Invalid metric label");
    }
    labels[key] = value;
  }
  if (
    input["agentId"] !== undefined &&
    (typeof input["agentId"] !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        input["agentId"],
      ))
  ) {
    throw new Error("Invalid metric agent");
  }
  if (
    typeof input["at"] !== "number" ||
    !Number.isSafeInteger(input["at"]) ||
    Math.abs(input["at"]) > 8.64e15
  )
    throw new Error("Invalid metric timestamp");
  if (
    typeof input["sourceKey"] !== "string" ||
    input["sourceKey"].length === 0 ||
    input["sourceKey"].length > MAX_SOURCE_KEY_LENGTH ||
    input["sourceKey"].includes("\u0000")
  )
    throw new Error("Invalid metric source key");
  if (
    input["coverage"] !== undefined &&
    input["coverage"] !== "reported" &&
    input["coverage"] !== "missing" &&
    input["coverage"] !== "unknown"
  )
    throw new Error("Invalid metric coverage");
  if (
    input["value"] !== undefined &&
    (typeof input["value"] !== "number" ||
      !Number.isFinite(input["value"]) ||
      input["value"] < 0 ||
      (definition.unit === "fraction" && input["value"] > 1) ||
      (definition.unit === "percent" && input["value"] > 100) ||
      ((definition.unit === "tokens" || definition.unit === "count") &&
        !Number.isSafeInteger(input["value"])))
  )
    throw new Error("Invalid metric value");
  if (
    input["value"] === undefined &&
    input["coverage"] !== "missing" &&
    input["coverage"] !== "unknown"
  )
    throw new Error("Metric value or coverage required");
  if (input["coverage"] === "missing" && input["value"] !== undefined)
    throw new Error("Missing metric cannot contain a value");
  return {
    metric,
    labels,
    at: input["at"],
    sourceKey: input["sourceKey"],
    ...(input["agentId"] === undefined ? {} : { agentId: input["agentId"] }),
    ...(input["value"] === undefined ? {} : { value: input["value"] }),
    ...(input["coverage"] === undefined ? {} : { coverage: input["coverage"] }),
  };
}

export function parseSourcePayload(input: unknown): SourcePayload {
  if (
    !record(input) ||
    input["version"] !== 1 ||
    !Array.isArray(input["observations"]) ||
    input["observations"].length === 0 ||
    input["observations"].length > 10000
  )
    throw new Error("Invalid metric source payload");
  return {
    version: 1,
    observations: input["observations"].map(validateObservation),
  };
}

export function serializeSourcePayload(payload: SourcePayload): string {
  return JSON.stringify(parseSourcePayload(payload));
}
