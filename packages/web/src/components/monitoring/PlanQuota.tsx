import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ArrowUpRightIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { InfoHint } from "@/components/ui/info-hint";
import { RelativeTime } from "@/components/ui/relative-time";

import type { PlanForecast } from "./planForecast";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export function useMinuteNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}

export function usePercent() {
  const { i18n } = useLingui();
  const format = new Intl.NumberFormat(i18n.locale, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  return (value: number) => format.format(value);
}

function useSpan() {
  const { i18n } = useLingui();
  return (ms: number) => {
    const unit = (value: number, kind: "minute" | "hour" | "day") =>
      new Intl.NumberFormat(i18n.locale, {
        style: "unit",
        unit: kind,
        unitDisplay: "long",
      }).format(value);
    if (ms < HOUR)
      return unit(Math.max(5, Math.round(ms / 60_000 / 5) * 5), "minute");
    if (ms < 2 * DAY) return unit(Math.round(ms / HOUR), "hour");
    return unit(Math.round(ms / DAY), "day");
  };
}

export function PlanNowBar({
  forecast,
  label,
}: {
  forecast: PlanForecast;
  label: string;
}) {
  const { t } = useLingui();
  const percent = usePercent();
  if (forecast.state === "idle")
    return (
      <span aria-hidden className="relative block h-3 min-w-24">
        <span className="absolute inset-x-0 top-1/2 block h-2 -translate-y-1/2 rounded-full bg-muted" />
      </span>
    );
  const used = Math.min(1, forecast.used);
  const projected =
    forecast.state === "early" ? used : Math.min(1, forecast.projected);
  const over = forecast.state === "runsOut" || forecast.state === "ranOut";
  const usedText = percent(forecast.used);
  const passedText = percent(forecast.elapsed);
  return (
    <span
      role="img"
      aria-label={t`${label}: ${usedText} used, ${passedText} of the window passed`}
      className="relative block h-3 min-w-24"
    >
      <span className="absolute inset-x-0 top-1/2 block h-2 -translate-y-1/2 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            "absolute inset-y-0 left-0 block",
            over
              ? "bg-[repeating-linear-gradient(135deg,var(--attention-soft)_0_3px,transparent_3px_6px)]"
              : "bg-[repeating-linear-gradient(135deg,var(--border)_0_3px,transparent_3px_6px)]",
          )}
          style={{ width: `${String(projected * 100)}%` }}
        />
        <span
          className={cn(
            "absolute inset-y-0 left-0 block",
            forecast.state === "ranOut" ? "bg-failed" : "bg-foreground/60",
          )}
          style={{ width: `${String(used * 100)}%` }}
        />
      </span>
      <span
        className="absolute inset-y-0 w-0.5 bg-foreground"
        style={{ left: `calc(${String(forecast.elapsed * 100)}% - 1px)` }}
      />
    </span>
  );
}

export function PlanStatus({
  forecast,
  reset,
}: {
  forecast: PlanForecast;
  reset: number | null;
}) {
  const span = useSpan();
  const percent = usePercent();
  if (forecast.state === "idle" || reset === null)
    return (
      <span className="text-muted-foreground">
        <Trans>Starts with the next call</Trans>
      </span>
    );
  const resets = <RelativeTime date={new Date(reset)} />;
  if (forecast.state === "ranOut")
    return (
      <span className="text-muted-foreground">
        <TriangleAlertIcon
          aria-hidden
          className="me-1 inline size-3.5 -translate-y-px text-failed"
        />
        <Trans>
          <span className="font-medium text-failed">Ran out</span>, resets{" "}
          {resets}
        </Trans>
      </span>
    );
  if (forecast.state === "runsOut") {
    const left = span(forecast.runsOutIn);
    return (
      <span className="text-muted-foreground">
        <TriangleAlertIcon
          aria-hidden
          className="me-1 inline size-3.5 -translate-y-px text-attention"
        />
        <Trans>
          <span className="font-medium text-foreground">
            Runs out in about {left}
          </span>
          , resets {resets}
        </Trans>
      </span>
    );
  }
  if (forecast.state === "early")
    return (
      <span className="text-muted-foreground">
        <Trans>Resets {resets}</Trans>
      </span>
    );
  const lands = percent(Math.min(1, forecast.projected));
  return (
    <span className="text-muted-foreground">
      <Trans>
        On pace for {lands}, resets {resets}
      </Trans>
    </span>
  );
}

export function PlanFaster({ forecast }: { forecast: PlanForecast }) {
  const { t } = useLingui();
  if (forecast.state === "idle" || !forecast.faster) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
      <ArrowUpRightIcon aria-hidden className="size-3.5" />
      <Trans>Faster in the last hour</Trans>
      <InfoHint label={t`Faster in the last hour`}>
        <Trans>
          Use in the last hour ran at least 1.4 times the average rate of this
          window so far. The forecast uses the faster rate when it runs out
          sooner.
        </Trans>
      </InfoHint>
    </span>
  );
}
