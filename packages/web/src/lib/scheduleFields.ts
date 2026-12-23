export const FREQUENCIES = [
  "once",
  "hourly",
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "custom",
] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface CronFields {
  frequency: Exclude<Frequency, "once">;
  minute: string;
  time: string;
  days: number[];
  dayOfMonth: string;
  cron: string;
}

export const DEFAULT_CRON = "0 9 * * 1-5";

const DEFAULTS: CronFields = {
  frequency: "custom",
  minute: "0",
  time: "09:00",
  days: [1],
  dayOfMonth: "1",
  cron: DEFAULT_CRON,
};

function wholeNumber(text: string, min: number, max: number): number | null {
  if (!/^\d{1,2}$/.test(text)) return null;
  const value = Number(text);
  return value >= min && value <= max ? value : null;
}

function weekdays(text: string): number[] | null {
  const days = new Set<number>();
  for (const part of text.split(",")) {
    const match = /^([0-7])(?:-([0-7]))?$/.exec(part);
    if (match === null) return null;
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first > last) return null;
    for (let day = first; day <= last; day += 1) days.add(day === 0 ? 7 : day);
  }
  return [...days].toSorted((a, b) => a - b);
}

export function readCron(cron: string): CronFields {
  const custom = { ...DEFAULTS, cron };
  const parts = cron.trim().split(/\s+/);
  const [minuteText, hourText, dayText, monthText, weekdayText] = parts;
  if (
    parts.length !== 5 ||
    minuteText === undefined ||
    hourText === undefined ||
    dayText === undefined ||
    weekdayText === undefined ||
    monthText !== "*"
  ) {
    return custom;
  }
  const minute = wholeNumber(minuteText, 0, 59);
  if (minute === null) return custom;
  const everyDay = dayText === "*" && weekdayText === "*";
  if (hourText === "*") {
    return everyDay
      ? { ...custom, frequency: "hourly", minute: String(minute) }
      : custom;
  }
  const hour = wholeNumber(hourText, 0, 23);
  if (hour === null) return custom;
  const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  if (everyDay) return { ...custom, frequency: "daily", time };
  if (dayText === "*") {
    const days = weekdays(weekdayText);
    if (days === null) return custom;
    return days.join() === "1,2,3,4,5"
      ? { ...custom, frequency: "weekdays", time }
      : { ...custom, frequency: "weekly", time, days };
  }
  const dayOfMonth = wholeNumber(dayText, 1, 31);
  return dayOfMonth === null || weekdayText !== "*"
    ? custom
    : {
        ...custom,
        frequency: "monthly",
        time,
        dayOfMonth: String(dayOfMonth),
      };
}

export type CronProblem = "minute" | "time" | "days" | "dayOfMonth";

export function writeCron(
  fields: CronFields,
): { cron: string } | { problem: CronProblem } {
  if (fields.frequency === "custom") return { cron: fields.cron.trim() };
  if (fields.frequency === "hourly") {
    const minute = wholeNumber(fields.minute.trim(), 0, 59);
    return minute === null
      ? { problem: "minute" }
      : { cron: `${String(minute)} * * * *` };
  }
  const [hourText = "", minuteText = ""] = fields.time.split(":");
  const hour = wholeNumber(hourText, 0, 23);
  const minute = wholeNumber(minuteText, 0, 59);
  if (hour === null || minute === null) return { problem: "time" };
  const at = `${String(minute)} ${String(hour)}`;
  switch (fields.frequency) {
    case "daily":
      return { cron: `${at} * * *` };
    case "weekdays":
      return { cron: `${at} * * 1-5` };
    case "weekly":
      return fields.days.length === 0
        ? { problem: "days" }
        : {
            cron: `${at} * * ${fields.days.toSorted((a, b) => a - b).join(",")}`,
          };
    case "monthly": {
      const day = wholeNumber(fields.dayOfMonth.trim(), 1, 31);
      return day === null
        ? { problem: "dayOfMonth" }
        : { cron: `${at} ${String(day)} * *` };
    }
  }
}
