import { describe, expect, it } from "vite-plus/test";

import type { TriggerDto } from "@/definitions/trigger.defn";

import { sortTriggers, triggerState } from "./triggerOrder";

const at = (hour: number) => new Date(Date.UTC(2027, 0, 1, hour));
const row = (name: string, values: Partial<TriggerDto>) =>
  ({
    name,
    paused: false,
    failing: false,
    done: false,
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: null,
    ...values,
  }) as TriggerDto;

const triggers = [
  row("never", { nextRunAt: at(1) }),
  row("delivered-b", { lastRunStatus: "delivered", nextRunAt: at(3) }),
  row("delivered-a", { lastRunStatus: "delivered", nextRunAt: at(3) }),
  row("delivered-soon", { lastRunStatus: "delivered", nextRunAt: at(2) }),
  row("empty", { lastRunStatus: "empty", nextRunAt: at(4) }),
  row("skipped", {
    lastRunStatus: "skipped",
    failing: true,
    nextRunAt: at(5),
  }),
  row("failed", { lastRunStatus: "failed", failing: true }),
];
const names = (direction: "asc" | "desc", key: "result" | "next") =>
  sortTriggers(triggers, { key, direction }).map((item) => item.name);

describe("sortTriggers", () => {
  it("puts problems first by result, breaks ties by next run and name, and keeps never-run last", () => {
    expect(names("asc", "result")).toEqual([
      "failed",
      "skipped",
      "empty",
      "delivered-soon",
      "delivered-a",
      "delivered-b",
      "never",
    ]);
    expect(names("desc", "result")).toEqual([
      "delivered-soon",
      "delivered-a",
      "delivered-b",
      "empty",
      "skipped",
      "failed",
      "never",
    ]);
  });

  it("keeps triggers without a next run last in both directions", () => {
    expect(names("asc", "next").at(-1)).toBe("failed");
    expect(names("desc", "next").at(-1)).toBe("failed");
  });
});

it("counts a failing trigger that is paused as paused", () => {
  expect(triggerState(row("held", { failing: true, paused: true }))).toBe(
    "paused",
  );
  expect(triggerState(row("broken", { failing: true }))).toBe("failing");
});
