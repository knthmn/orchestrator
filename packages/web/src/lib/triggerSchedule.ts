import { Cron } from "croner";
import cronstrue from "cronstrue/i18n";

import type { TriggerSchedule } from "@/definitions/trigger.defn";

export type ScheduleCheck =
  | { type: "ok" }
  | {
      type: "INVALID_SCHEDULE";
      problem: "fields" | "never" | "invalid";
      message: string;
    }
  | { type: "INVALID_TIME_ZONE" };

export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
    return true;
  } catch {
    return false;
  }
}

function cron(schedule: Extract<TriggerSchedule, { type: "cron" }>): Cron {
  return new Cron(schedule.cron, {
    timezone: schedule.timeZone,
    paused: true,
  });
}

export function checkSchedule(schedule: TriggerSchedule): ScheduleCheck {
  if (schedule.type === "once") {
    return schedule.timeZone === undefined || isTimeZone(schedule.timeZone)
      ? { type: "ok" }
      : { type: "INVALID_TIME_ZONE" };
  }
  if (!isTimeZone(schedule.timeZone)) return { type: "INVALID_TIME_ZONE" };
  if (schedule.cron.trim().split(/\s+/).length !== 5) {
    return {
      type: "INVALID_SCHEDULE",
      problem: "fields",
      message:
        "Use a 5-field cron expression: minute, hour, day of month, month, day of week.",
    };
  }
  try {
    if (cron(schedule).nextRun() === null) {
      return {
        type: "INVALID_SCHEDULE",
        problem: "never",
        message: "The cron expression never runs.",
      };
    }
  } catch (error) {
    return {
      type: "INVALID_SCHEDULE",
      problem: "invalid",
      message: error instanceof Error ? error.message : String(error),
    };
  }
  return { type: "ok" };
}

export function nextRunAfter(
  schedule: TriggerSchedule,
  after: Date,
): Date | null {
  if (schedule.type === "once") {
    const runAt = new Date(schedule.runAt);
    return runAt > after ? runAt : null;
  }
  return cron(schedule).nextRun(after);
}

export function nextRuns(
  schedule: TriggerSchedule,
  count: number,
  after = new Date(),
): Date[] {
  if (schedule.type === "once") {
    const next = nextRunAfter(schedule, after);
    return next === null ? [] : [next];
  }
  return cron(schedule).nextRuns(count, after);
}

export function describeSchedule(
  schedule: TriggerSchedule,
  options: { locale?: string; timeZone?: string } = {},
): string {
  const locale = options.locale ?? "en";
  if (schedule.type === "once") {
    const timeZone = schedule.timeZone ?? options.timeZone ?? "UTC";
    const time = new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone,
    }).format(new Date(schedule.runAt));
    return `${time} (${timeZone})`;
  }
  try {
    const text = cronstrue.toString(schedule.cron, {
      locale: locale.split("-")[0] ?? "en",
      use24HourTimeFormat: true,
      throwExceptionOnParseError: true,
    });
    return `${text} (${schedule.timeZone})`;
  } catch {
    return `${schedule.cron} (${schedule.timeZone})`;
  }
}

export function sameRuns(a: TriggerSchedule, b: TriggerSchedule): boolean {
  if (a.type === "once" && b.type === "once") {
    return Date.parse(a.runAt) === Date.parse(b.runAt);
  }
  if (a.type === "cron" && b.type === "cron") {
    return a.cron.trim() === b.cron.trim() && a.timeZone === b.timeZone;
  }
  return false;
}

export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function waitsForResume(trigger: {
  schedule: TriggerSchedule | null;
  nextRunAt: Date | null;
  done: boolean;
}): boolean {
  return (
    trigger.schedule?.type === "once" &&
    trigger.nextRunAt === null &&
    !trigger.done
  );
}
