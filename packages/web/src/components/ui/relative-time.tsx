import { useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { useEffect, useState } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

function formatDistance(locale: string, date: Date, now: Date): string {
  const delta = date.getTime() - now.getTime();
  const abs = Math.abs(delta);
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "narrow",
  });
  if (abs < HOUR) return format.format(Math.round(delta / MINUTE), "minute");
  if (abs < DAY) return format.format(Math.round(delta / HOUR), "hour");
  if (abs < WEEK) return format.format(Math.round(delta / DAY), "day");
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatExactTime(locale: string, date: Date): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  }).format(date);
}

function refreshDelay(delta: number): number | null {
  if (delta <= -WEEK) return null;
  if (delta <= -MINUTE) return Math.min(MINUTE, WEEK + delta);
  if (delta <= 0) return MINUTE + delta;
  if (delta < MINUTE) return delta;
  if (delta < WEEK) return Math.min(MINUTE, delta - MINUTE + 1);
  return Math.min(delta - WEEK + 1, 2_147_483_647);
}

function TimeLabel({ date }: { date: Date }) {
  const { i18n, t } = useLingui();
  const [now, setNow] = useState(() => new Date());
  const delta = date.getTime() - now.getTime();
  const delay = refreshDelay(delta);
  useEffect(() => {
    if (delay === null) return undefined;
    const timer = window.setTimeout(
      () => {
        setNow(new Date());
      },
      now.getTime() + delay - Date.now(),
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [delay, now]);

  const imminent = delta > 0 && delta < MINUTE;
  return (
    <time
      dateTime={date.toISOString()}
      aria-label={imminent ? t`in less than a minute` : undefined}
      suppressHydrationWarning
    >
      {imminent
        ? t`in <1m`
        : Math.abs(delta) < MINUTE
          ? t`just now`
          : formatDistance(i18n.locale, date, now)}
    </time>
  );
}

export function RelativeTime({
  date,
  className,
}: {
  date: Date;
  className?: string | undefined;
}) {
  const { i18n } = useLingui();
  const exact = formatExactTime(i18n.locale, date);
  return (
    <Tooltip>
      <TooltipTrigger
        aria-description={exact}
        className={cn(
          "cursor-default rounded-sm tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        <TimeLabel key={date.getTime()} date={date} />
      </TooltipTrigger>
      <TooltipContent>{exact}</TooltipContent>
    </Tooltip>
  );
}
