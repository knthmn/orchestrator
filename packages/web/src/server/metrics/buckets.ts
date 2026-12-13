import { validateObservation, type Observation } from "./types";

export const TIERS: readonly { seconds: number; retentionMs: number }[] = [
  { seconds: 10, retentionMs: 60 * 60 * 1000 },
  { seconds: 60, retentionMs: 24 * 60 * 60 * 1000 },
  { seconds: 600, retentionMs: 30 * 24 * 60 * 60 * 1000 },
  { seconds: 3600, retentionMs: 365 * 24 * 60 * 60 * 1000 },
];

export function bucketStart(at: number, seconds: number): number {
  if (
    !Number.isSafeInteger(at) ||
    !Number.isSafeInteger(seconds) ||
    seconds <= 0 ||
    seconds > Number.MAX_SAFE_INTEGER / 1000
  )
    throw new Error("Invalid bucket bounds");
  return Math.floor(at / (seconds * 1000)) * seconds * 1000;
}

export function retainedTiers(at: number, now: number) {
  return TIERS.filter(
    (tier) =>
      bucketStart(at, tier.seconds) + tier.seconds * 1000 >
      now - tier.retentionMs,
  );
}

export function seriesKey(observation: Observation): string {
  const validated = validateObservation(observation);
  return JSON.stringify([
    validated.metric,
    validated.agentId?.toLowerCase() ?? null,
    Object.fromEntries(
      Object.entries(validated.labels).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      ),
    ),
  ]);
}

export type BucketAggregate = {
  sampleCount: number;
  sum: number | null;
  min: number | null;
  max: number | null;
  lastValue: number | null;
  lastAt: number | null;
  lastSourceKey: string | null;
  reportedCount: number;
  missingCount: number;
  unknownCoverageCount: number;
};

export function emptyBucket(): BucketAggregate {
  return {
    sampleCount: 0,
    sum: null,
    min: null,
    max: null,
    lastValue: null,
    lastAt: null,
    lastSourceKey: null,
    reportedCount: 0,
    missingCount: 0,
    unknownCoverageCount: 0,
  };
}

export function observationBucket(observation: Observation): BucketAggregate {
  const validated = validateObservation(observation);
  const bucket = emptyBucket();
  if (validated.value !== undefined) {
    bucket.sampleCount = 1;
    bucket.sum = validated.value;
    bucket.min = validated.value;
    bucket.max = validated.value;
    bucket.lastValue = validated.value;
    bucket.lastAt = validated.at;
    bucket.lastSourceKey = validated.sourceKey;
  }
  bucket.reportedCount = Number(validated.coverage === "reported");
  bucket.missingCount = Number(validated.coverage === "missing");
  bucket.unknownCoverageCount = Number(validated.coverage === "unknown");
  return bucket;
}

export function mergeBuckets(
  left: BucketAggregate,
  right: BucketAggregate,
): BucketAggregate {
  const latest =
    right.lastAt !== null &&
    (left.lastAt === null ||
      right.lastAt > left.lastAt ||
      (right.lastAt === left.lastAt &&
        Buffer.compare(
          Buffer.from(right.lastSourceKey ?? ""),
          Buffer.from(left.lastSourceKey ?? ""),
        ) > 0))
      ? right
      : left;
  const sampleCount = left.sampleCount + right.sampleCount;
  return {
    sampleCount,
    sum: sampleCount === 0 ? null : (left.sum ?? 0) + (right.sum ?? 0),
    min:
      left.min === null
        ? right.min
        : right.min === null
          ? left.min
          : Math.min(left.min, right.min),
    max:
      left.max === null
        ? right.max
        : right.max === null
          ? left.max
          : Math.max(left.max, right.max),
    lastValue: latest.lastValue,
    lastAt: latest.lastAt,
    lastSourceKey: latest.lastSourceKey,
    reportedCount: left.reportedCount + right.reportedCount,
    missingCount: left.missingCount + right.missingCount,
    unknownCoverageCount:
      left.unknownCoverageCount + right.unknownCoverageCount,
  };
}

export function bucketAverage(bucket: BucketAggregate): number | null {
  return bucket.sampleCount === 0 || bucket.sum === null
    ? null
    : bucket.sum / bucket.sampleCount;
}
