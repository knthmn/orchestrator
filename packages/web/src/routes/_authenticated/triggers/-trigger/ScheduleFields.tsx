import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { useId } from "react";

import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { TimeZonePicker } from "@/components/ui/time-zone-picker";
import type { TriggerSchedule } from "@/definitions/trigger.defn";
import {
  type CronFields,
  DEFAULT_CRON,
  type Frequency,
  readCron,
  writeCron,
} from "@/lib/scheduleFields";
import {
  browserTimeZone,
  checkSchedule,
  isTimeZone,
  nextRuns,
} from "@/lib/triggerSchedule";

import { FormRow, RowError, RowHint } from "./Rows";

const PREVIEW_COUNT = 3;
const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ScheduleValue {
  isOnce: boolean;
  runAt: string;
  cron: CronFields;
  timeZone: string;
}

export type ScheduleProblem =
  | "runAt"
  | "minute"
  | "time"
  | "days"
  | "dayOfMonth"
  | "timeZone"
  | "fields"
  | "never"
  | "invalid";

function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export function readSchedule(
  schedule: TriggerSchedule | null | undefined,
): ScheduleValue {
  const isCron = schedule?.type === "cron";
  return {
    isOnce: schedule?.type === "once",
    runAt: schedule?.type === "once" ? toLocalInput(schedule.runAt) : "",
    cron: readCron(isCron ? schedule.cron : DEFAULT_CRON),
    timeZone: isCron ? schedule.timeZone : browserTimeZone(),
  };
}

export function writeSchedule(
  value: ScheduleValue,
  saved?: TriggerSchedule | null,
): { schedule: TriggerSchedule } | { problem: ScheduleProblem } {
  if (value.isOnce) {
    if (saved?.type === "once" && toLocalInput(saved.runAt) === value.runAt)
      return { schedule: saved };
    const date = new Date(value.runAt);
    return Number.isNaN(date.getTime())
      ? { problem: "runAt" }
      : {
          schedule: {
            type: "once",
            runAt: date.toISOString(),
            timeZone: browserTimeZone(),
          },
        };
  }
  const written = writeCron(value.cron);
  if ("problem" in written) return written;
  const timeZone = value.timeZone.trim();
  if (!isTimeZone(timeZone)) return { problem: "timeZone" };
  const schedule = { type: "cron" as const, cron: written.cron, timeZone };
  const checked = checkSchedule(schedule);
  return checked.type === "INVALID_SCHEDULE"
    ? { problem: checked.problem }
    : { schedule };
}

export function useScheduleProblem() {
  const { t } = useLingui();
  return (problem: ScheduleProblem): string => {
    switch (problem) {
      case "runAt":
        return t`Enter the date and time of the run.`;
      case "minute":
        return t`Enter a minute from 0 to 59.`;
      case "time":
        return t`Enter a time.`;
      case "days":
        return t`Choose at least one day.`;
      case "dayOfMonth":
        return t`Enter a day from 1 to 31.`;
      case "timeZone":
        return t`Choose a time zone.`;
      case "fields":
        return t`Enter 5 fields: minute, hour, day of month, month and day of week.`;
      case "never":
        return t`This cron expression never runs. Check the day and month.`;
      case "invalid":
        return t`Enter a valid cron expression, such as 0 9 * * 1-5.`;
    }
  };
}

export function ScheduleFields({
  id,
  value,
  onChange,
  startsPaused,
  error,
}: {
  id: string;
  value: ScheduleValue;
  onChange: (value: ScheduleValue) => void;
  startsPaused: boolean;
  error?: string | undefined;
}) {
  const { t } = useLingui();
  const errorId = useId();
  const labelId = useId();
  const { cron } = value;
  const frequency: Frequency = value.isOnce ? "once" : cron.frequency;
  const invalid = error !== undefined;
  const control = {
    "aria-invalid": invalid || undefined,
    "aria-describedby": invalid ? errorId : undefined,
  };
  const setCron = (changes: Partial<CronFields>) => {
    onChange({ ...value, cron: { ...cron, ...changes } });
  };
  const setFrequency = (next: Frequency) => {
    if (next === "once") {
      onChange({ ...value, isOnce: true });
      return;
    }
    const written = writeCron(cron);
    onChange({
      ...value,
      isOnce: false,
      cron: {
        ...cron,
        frequency: next,
        ...(next === "custom" && "cron" in written
          ? { cron: written.cron }
          : {}),
      },
    });
  };
  const hasTime = ["daily", "weekdays", "weekly", "monthly"].includes(
    frequency,
  );
  const timeAndZone = (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <Input
        {...control}
        type="time"
        aria-label={t`Time`}
        className="h-9"
        value={cron.time}
        onChange={(event) => {
          setCron({ time: event.target.value });
        }}
      />
      <Zone value={value} onChange={onChange} />
    </div>
  );
  return (
    <FormRow label={<Trans>Runs</Trans>} labelId={labelId}>
      <div role="group" aria-labelledby={labelId}>
        <div className="space-y-2">
          <div
            className={cn(
              "grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)]",
              (frequency === "monthly" || frequency === "hourly") &&
                "grid-cols-[minmax(0,1fr)_auto]",
            )}
          >
            <SearchableSelect<Frequency>
              search={false}
              required
              id={id}
              label={t`How often`}
              value={frequency}
              options={[
                { value: "once", label: t`Once` },
                { value: "hourly", label: t`Every hour` },
                { value: "daily", label: t`Every day` },
                { value: "weekdays", label: t`Every weekday` },
                { value: "weekly", label: t`Every week` },
                { value: "monthly", label: t`Every month` },
                { value: "custom", label: t`Custom (cron)` },
              ]}
              onValueChange={setFrequency}
              aria-describedby={control["aria-describedby"]}
            />
            {frequency === "once" ? (
              <Input
                {...control}
                type="datetime-local"
                aria-label={t`Date and time`}
                className="h-9"
                value={value.runAt}
                onChange={(event) => {
                  onChange({ ...value, runAt: event.target.value });
                }}
              />
            ) : frequency === "custom" ? (
              <Input
                {...control}
                aria-label={t`Cron expression`}
                className="h-9 font-mono"
                autoComplete="off"
                spellCheck={false}
                value={cron.cron}
                onChange={(event) => {
                  setCron({ cron: event.target.value });
                }}
              />
            ) : frequency === "weekly" ? (
              <Days
                value={cron.days}
                onChange={(days) => {
                  setCron({ days });
                }}
              />
            ) : frequency === "monthly" ? (
              <label
                htmlFor={`${id}-dayOfMonth`}
                className="flex items-center gap-2 whitespace-nowrap"
              >
                <Trans>on day</Trans>
                <Input
                  {...control}
                  id={`${id}-dayOfMonth`}
                  inputMode="numeric"
                  className="h-9 w-16"
                  value={cron.dayOfMonth}
                  onChange={(event) => {
                    setCron({ dayOfMonth: event.target.value });
                  }}
                />
              </label>
            ) : frequency === "hourly" ? (
              <label
                htmlFor={`${id}-minute`}
                className="flex items-center gap-2 whitespace-nowrap"
              >
                <Trans>at minute</Trans>
                <Input
                  {...control}
                  id={`${id}-minute`}
                  inputMode="numeric"
                  className="h-9 w-16"
                  value={cron.minute}
                  onChange={(event) => {
                    setCron({ minute: event.target.value });
                  }}
                />
              </label>
            ) : (
              timeAndZone
            )}
          </div>
          {frequency === "weekly" || frequency === "monthly"
            ? timeAndZone
            : null}
          {hasTime || frequency === "once" ? null : (
            <Zone value={value} onChange={onChange} />
          )}
        </div>
        {frequency === "custom" ? (
          <RowHint>
            <Trans>Minute, hour, day of month, month, day of week</Trans>
          </RowHint>
        ) : null}
        <RowError id={errorId}>{error}</RowError>
        <Preview value={value} startsPaused={startsPaused} />
      </div>
    </FormRow>
  );
}

function Zone({
  value,
  onChange,
}: {
  value: ScheduleValue;
  onChange: (value: ScheduleValue) => void;
}) {
  return (
    <TimeZonePicker
      value={value.timeZone}
      onValueChange={(timeZone) => {
        onChange({ ...value, timeZone });
      }}
    />
  );
}

function Preview({
  value,
  startsPaused,
}: {
  value: ScheduleValue;
  startsPaused: boolean;
}) {
  const { i18n } = useLingui();
  const zone = browserTimeZone();
  if (value.isOnce)
    return (
      <RowHint>
        <Trans>{zone} time</Trans>
      </RowHint>
    );
  const written = writeSchedule(value);
  if ("problem" in written) return null;
  const format = new Intl.DateTimeFormat(i18n.locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: value.timeZone,
  });
  const runs = nextRuns(written.schedule, PREVIEW_COUNT);
  return (
    <RowHint>
      {startsPaused ? (
        <Trans>Runs after you resume it:</Trans>
      ) : (
        <Trans>Next:</Trans>
      )}
      {runs.map((date, index) => (
        <span key={date.getTime()}>
          {" "}
          <span className="whitespace-nowrap tabular-nums">
            {format.format(date)}
            {index < runs.length - 1 ? ";" : ""}
          </span>
        </span>
      ))}
    </RowHint>
  );
}

function Days({
  value,
  onChange,
}: {
  value: number[];
  onChange: (days: number[]) => void;
}) {
  const { t, i18n } = useLingui();
  const names = {
    short: new Intl.DateTimeFormat(i18n.locale, {
      weekday: "short",
      timeZone: "UTC",
    }),
    long: new Intl.DateTimeFormat(i18n.locale, {
      weekday: "long",
      timeZone: "UTC",
    }),
  };
  return (
    <div
      role="group"
      aria-label={t`Days`}
      className="grid h-9 grid-cols-7 divide-x divide-input overflow-hidden rounded-md border border-input pointer-coarse:h-11"
    >
      {[1, 2, 3, 4, 5, 6, 7].map((day) => {
        const date = new Date(MONDAY + (day - 1) * DAY_MS);
        const isOn = value.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={isOn}
            aria-label={names.long.format(date)}
            className={cn(
              "text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              isOn
                ? "bg-input font-semibold text-foreground"
                : "text-muted-foreground hover:bg-subtle hover:text-foreground",
            )}
            onClick={() => {
              onChange(
                isOn ? value.filter((item) => item !== day) : [...value, day],
              );
            }}
          >
            {names.short.format(date)}
          </button>
        );
      })}
    </div>
  );
}
