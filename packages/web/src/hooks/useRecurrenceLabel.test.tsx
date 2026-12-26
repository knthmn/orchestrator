import { renderHook } from "@testing-library/react";
import { expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerSchedule } from "@/definitions/trigger.defn";

import { useRecurrenceLabel } from "./useRecurrenceLabel";

const cron = (expression: string): TriggerSchedule => ({
  type: "cron",
  cron: expression,
  timeZone: "Australia/Sydney",
});

it.each<[TriggerSchedule, string]>([
  [cron("0 9 * * *"), "Every day at 09:00 (Australia/Sydney)"],
  [cron("0 9 * * 1-5"), "At 09:00, Monday through Friday (Australia/Sydney)"],
  [cron("0 9 * * 1"), "At 09:00, every Monday (Australia/Sydney)"],
  [
    { type: "once", runAt: "2027-03-14T06:00:00.000Z", timeZone: "UTC" },
    "Once, Mar 14, 2027, 06:00 (UTC)",
  ],
])("describes %o", (schedule, expected) => {
  const { result } = renderHook(() => useRecurrenceLabel(), {
    wrapper: ComponentTestingProvider,
  });
  expect(result.current(schedule)).toBe(expected);
});
