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

export function formatRelativeTime(
  locale: string,
  date: Date,
  now: Date,
  justNow: string,
): string {
  const delta = date.getTime() - now.getTime();
  const abs = Math.abs(delta);
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "narrow",
  });
  if (abs < MINUTE) return justNow;
  if (abs < HOUR) return format.format(Math.round(delta / MINUTE), "minute");
  if (abs < DAY) return format.format(Math.round(delta / HOUR), "hour");
  if (abs < 7 * DAY) return format.format(Math.round(delta / DAY), "day");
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

export function refreshDelay(date: Date, now: Date): number | null {
  const delta = date.getTime() - now.getTime();
  const abs = Math.abs(delta);
  if (abs < MINUTE) return 10_000;
  if (abs < 7 * DAY) return MINUTE;
  if (delta >= 7 * DAY) return Math.min(delta - 7 * DAY + 1, 2_147_483_647);
  return null;
}

function useNow(date: Date): Date {
  const [now, setNow] = useState(() => new Date());
  const delay = refreshDelay(date, now);
  useEffect(() => {
    if (delay === null) return undefined;
    const timer = window.setTimeout(() => {
      setNow(new Date());
    }, delay);
    return () => {
      window.clearTimeout(timer);
    };
  }, [delay, now]);
  return now;
}

export function RelativeTime({
  date,
  className,
}: {
  date: Date;
  className?: string | undefined;
}) {
  const { i18n, t } = useLingui();
  const now = useNow(date);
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
        <time dateTime={date.toISOString()} suppressHydrationWarning>
          {formatRelativeTime(i18n.locale, date, now, t`just now`)}
        </time>
      </TooltipTrigger>
      <TooltipContent>{exact}</TooltipContent>
    </Tooltip>
  );
}
