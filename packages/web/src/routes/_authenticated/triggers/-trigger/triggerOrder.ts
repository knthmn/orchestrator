import type { ListSort } from "@/components/page/listSearch";
import type { TriggerDto, TriggerRunStatus } from "@/definitions/trigger.defn";

export const TRIGGER_SORT_KEYS = ["next", "name", "last", "result"] as const;
export type TriggerSortKey = (typeof TRIGGER_SORT_KEYS)[number];

export const TRIGGER_STATES = ["active", "failing", "paused", "done"] as const;
export type TriggerStateName = (typeof TRIGGER_STATES)[number];

const RESULT_ORDER: readonly TriggerRunStatus[] = [
  "failed",
  "skipped",
  "empty",
  "delivered",
  "pending",
];

export function triggerState(trigger: TriggerDto): TriggerStateName {
  if (trigger.paused) return "paused";
  if (trigger.failing) return "failing";
  return trigger.done ? "done" : "active";
}

const nextRun = (trigger: TriggerDto) =>
  trigger.paused ? undefined : trigger.nextRunAt?.getTime();

function sortValue(
  trigger: TriggerDto,
  key: Exclude<TriggerSortKey, "name">,
): number | undefined {
  if (key === "next") return nextRun(trigger);
  if (key === "last") return trigger.lastRunAt?.getTime();
  return trigger.lastRunStatus === null
    ? undefined
    : RESULT_ORDER.indexOf(trigger.lastRunStatus);
}

function compare(
  a: number | undefined,
  b: number | undefined,
  sign: 1 | -1,
): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return sign * (a - b);
}

export function sortTriggers(
  triggers: readonly TriggerDto[],
  { key, direction }: ListSort<TriggerSortKey>,
): TriggerDto[] {
  const sign = direction === "asc" ? 1 : -1;
  return triggers.toSorted((a, b) => {
    const byName = a.name.localeCompare(b.name);
    if (key === "name") return sign * byName;
    return (
      compare(sortValue(a, key), sortValue(b, key), sign) ||
      compare(nextRun(a), nextRun(b), 1) ||
      byName
    );
  });
}
