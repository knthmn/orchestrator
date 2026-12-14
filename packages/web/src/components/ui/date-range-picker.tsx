import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { useId, useState } from "react";
import { DayPicker, type DateRange } from "react-day-picker";

import { Button } from "@/components/ui/button";
import { FilterTrigger } from "@/components/ui/filter-trigger";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useIsMobile } from "@/hooks/useIsMobile";

export interface DateRangePreset {
  id: string;
  label: string;
}

export type DateRangeValue =
  | { kind: "preset"; id: string }
  | { kind: "range"; from: Date; to: Date };

export const DEFAULT_DATE_RANGE_PRESETS = [
  "last-hour",
  "today",
  "last-24-hours",
  "last-7-days",
] as const;

export type DateRangePresetId = (typeof DEFAULT_DATE_RANGE_PRESETS)[number];

export function isDateRangePresetId(id: string): id is DateRangePresetId {
  return (DEFAULT_DATE_RANGE_PRESETS as readonly string[]).includes(id);
}

export function resolvePreset(
  id: DateRangePresetId,
  now: Date,
): { from: Date; to: Date } {
  const hour = 3_600_000;
  switch (id) {
    case "last-hour":
      return { from: new Date(now.getTime() - hour), to: now };
    case "today": {
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      return { from: start, to: now };
    }
    case "last-24-hours":
      return { from: new Date(now.getTime() - 24 * hour), to: now };
    case "last-7-days":
      return { from: new Date(now.getTime() - 7 * 24 * hour), to: now };
  }
}

function toTimeInput(date: Date): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function withTime(date: Date, time: string, fallback: string): Date {
  const [hours, minutes] = (/^\d{1,2}:\d{2}$/.test(time) ? time : fallback)
    .split(":")
    .map(Number);
  const next = new Date(date);
  next.setHours(hours ?? 0, minutes ?? 0, 0, 0);
  return next;
}

export function formatDateRange(
  locale: string,
  from: Date,
  to: Date,
  now: Date,
): string {
  const sameYear = from.getFullYear() === to.getFullYear();
  const thisYear = to.getFullYear() === now.getFullYear();
  const wholeDays =
    toTimeInput(from) === "00:00" && toTimeInput(to) === "23:59";
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear && thisYear ? {} : { year: "numeric" }),
    ...(wholeDays ? {} : { hour: "numeric", minute: "2-digit" }),
  }).formatRange(from, to);
}

function CustomRange({
  initial,
  onApply,
}: {
  initial: { from: Date; to: Date } | undefined;
  onApply: (from: Date, to: Date) => void;
}) {
  const { i18n, t } = useLingui();
  const isMobile = useIsMobile();
  const [error, setError] = useState(false);
  const errorId = useId();
  const [range, setRange] = useState<DateRange | undefined>(initial);
  const [fromTime, setFromTime] = useState(
    initial === undefined ? "00:00" : toTimeInput(initial.from),
  );
  const [toTime, setToTime] = useState(
    initial === undefined ? "23:59" : toTimeInput(initial.to),
  );
  const [month] = useState(() => {
    const today = new Date();
    return isMobile
      ? today
      : new Date(today.getFullYear(), today.getMonth() - 1);
  });
  const fromId = useId();
  const toId = useId();
  const from = range?.from;
  const to = range?.to ?? range?.from;
  return (
    <div className="p-3">
      <DayPicker
        labels={{
          labelNav: () => t`Month navigation`,
          labelNext: () => t`Next month`,
          labelPrevious: () => t`Previous month`,
          labelDayButton: (date, modifiers) => {
            const day = new Intl.DateTimeFormat(i18n.locale, {
              dateStyle: "full",
            }).format(date);
            const label = modifiers["today"] === true ? t`Today, ${day}` : day;
            return modifiers["selected"] === true
              ? t`${label}, selected`
              : label;
          },
        }}
        mode="range"
        numberOfMonths={isMobile ? 1 : 2}
        defaultMonth={from ?? month}
        selected={range}
        onSelect={setRange}
        classNames={{
          root: "relative",
          months: "flex gap-6",
          month_caption:
            "flex h-8 items-center justify-center text-sm font-medium",
          nav: "absolute inset-x-0 top-0 z-10 flex justify-between",
          button_previous:
            "flex size-8 items-center justify-center rounded-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
          button_next:
            "flex size-8 items-center justify-center rounded-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
          chevron: "size-3.5 fill-muted-foreground",
          month_grid: "border-collapse",
          weekday: "h-7 w-9 text-xs font-normal text-muted-foreground",
          day: "p-0 text-center text-sm tabular-nums",
          day_button:
            "size-9 rounded-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
          today: "font-semibold",
          outside: "text-faint",
          hidden: "invisible",
          disabled: "opacity-50",
          range_middle: "bg-accent [&>button]:rounded-none",
          range_start:
            "rounded-s-sm bg-accent [&>button]:bg-primary [&>button]:text-primary-foreground",
          range_end:
            "rounded-e-sm bg-accent [&>button]:bg-primary [&>button]:text-primary-foreground",
        }}
      />
      <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3">
        <div className="grid gap-1">
          <label htmlFor={fromId} className="text-xs text-muted-foreground">
            <Trans>Start time</Trans>
          </label>
          <Input
            id={fromId}
            type="time"
            value={fromTime}
            onChange={(event) => {
              setFromTime(event.target.value);
              setError(false);
            }}
            className="h-8 w-28 tabular-nums"
          />
        </div>
        <div className="grid gap-1">
          <label htmlFor={toId} className="text-xs text-muted-foreground">
            <Trans>End time</Trans>
          </label>
          <Input
            id={toId}
            aria-invalid={error}
            aria-describedby={error ? errorId : undefined}
            type="time"
            value={toTime}
            onChange={(event) => {
              setToTime(event.target.value);
              setError(false);
            }}
            className="h-8 w-28 tabular-nums"
          />
        </div>
        <Button
          size="sm"
          className="ms-auto"
          disabled={from === undefined || to === undefined}
          onClick={() => {
            if (from === undefined || to === undefined) return;
            const start = withTime(from, fromTime, "00:00");
            const end = withTime(to, toTime, "23:59");
            if (end < start) {
              setError(true);
              return;
            }
            setError(false);
            onApply(start, end);
          }}
        >
          <Trans>Apply</Trans>
        </Button>
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-2 text-xs text-destructive">
          <Trans>The end time is before the start time.</Trans>
        </p>
      ) : null}
    </div>
  );
}

export function DateRangePicker({
  label,
  presets,
  extras = [],
  value,
  onValueChange,
  className,
  required = false,
}: {
  required?: boolean | undefined;
  label: string;
  presets: DateRangePreset[];
  extras?: DateRangePreset[] | undefined;
  value: DateRangeValue | null;
  onValueChange: (value: DateRangeValue | null) => void;
  className?: string | undefined;
}) {
  const { i18n, t } = useLingui();
  const [open, setOpen] = useState(false);
  const [now] = useState(() => new Date());
  const [custom, setCustom] = useState(value?.kind === "range");
  const summary =
    value === null
      ? []
      : value.kind === "range"
        ? [formatDateRange(i18n.locale, value.from, value.to, now)]
        : [
            [...presets, ...extras].find((preset) => preset.id === value.id)
              ?.label ?? value.id,
          ];
  const choose = (next: DateRangeValue) => {
    onValueChange(next);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setCustom(value?.kind === "range");
      }}
    >
      <FilterTrigger
        name={label}
        clearable={!required}
        values={summary}
        onClear={() => {
          if (!required) onValueChange(null);
        }}
        className={className}
        render={(props) => <PopoverTrigger {...props} />}
      />
      <PopoverContent aria-label={label} className="flex flex-col sm:flex-row">
        <div
          role="group"
          aria-label={t`Presets`}
          className="flex flex-row flex-wrap gap-1 border-b border-border p-1 sm:w-40 sm:flex-col sm:flex-nowrap sm:border-e sm:border-b-0"
        >
          {presets.map((preset) => {
            const selected =
              !custom && value?.kind === "preset" && value.id === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  choose({ kind: "preset", id: preset.id });
                }}
                className={cn(
                  "rounded-sm px-2 py-1.5 text-start text-sm whitespace-nowrap outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  selected && "bg-accent font-medium",
                )}
              >
                {preset.label}
              </button>
            );
          })}
          <button
            type="button"
            aria-pressed={custom}
            onClick={() => {
              setCustom(true);
            }}
            className={cn(
              "rounded-sm px-2 py-1.5 text-start text-sm whitespace-nowrap outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              custom && "bg-accent font-medium",
            )}
          >
            <Trans>Custom range</Trans>
          </button>
          {extras.map((extra, index) => {
            const selected =
              !custom && value?.kind === "preset" && value.id === extra.id;
            return (
              <button
                key={extra.id}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  choose({ kind: "preset", id: extra.id });
                }}
                className={cn(
                  "rounded-sm px-2 py-1.5 text-start text-sm whitespace-nowrap outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  index === 0 && "sm:mt-1 sm:border-t sm:border-border sm:pt-2",
                  selected && "bg-accent font-medium",
                )}
              >
                {extra.label}
              </button>
            );
          })}
        </div>
        {custom ? (
          <CustomRange
            initial={
              value?.kind === "range"
                ? { from: value.from, to: value.to }
                : undefined
            }
            onApply={(from, to) => {
              choose({ kind: "range", from, to });
            }}
          />
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
