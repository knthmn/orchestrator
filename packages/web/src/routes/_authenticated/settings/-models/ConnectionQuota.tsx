import type { I18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";

import type {
  ConnectionQuotaDto,
  QuotaWindowDto,
} from "@/definitions/modelQuota.defn";
import { formatRelative } from "@/lib/relativeTime";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function ConnectionQuota({
  quota,
  now,
}: {
  quota: ConnectionQuotaDto;
  now: number;
}) {
  const { t, i18n } = useLingui();
  const extraUsed =
    quota.extraUsage?.used == null ? "" : money(i18n, quota.extraUsage.used);
  const extraLimit =
    quota.extraUsage?.limit == null ? "" : money(i18n, quota.extraUsage.limit);
  const updated =
    quota.observedAt === null
      ? ""
      : formatRelative(i18n.locale, Date.parse(quota.observedAt) - now);
  const hasReading = quota.windows.length > 0 || quota.extraUsage !== null;
  return (
    <div className="mt-3 max-w-xl space-y-2 text-sm">
      {hasReading ? (
        <ul aria-label={t`Quota`} className="space-y-2 sm:space-y-1.5">
          {quota.windows.map((window) => (
            <WindowRow key={window.id} window={window} now={now} />
          ))}
          {quota.extraUsage === null ? null : (
            <li className="grid grid-cols-[1fr_auto] gap-x-3 sm:grid-cols-[7.5rem_1fr]">
              <span className="text-muted-foreground">
                <Trans>Extra usage</Trans>
              </span>
              <span>
                {!quota.extraUsage.enabled ? (
                  <Trans>Off</Trans>
                ) : quota.extraUsage.used !== null &&
                  quota.extraUsage.limit !== null ? (
                  <Trans>
                    {extraUsed} of {extraLimit}
                  </Trans>
                ) : (
                  <Trans>On</Trans>
                )}
              </span>
            </li>
          )}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {!hasReading || quota.observedAt === null ? (
          <Trans>No quota reading yet</Trans>
        ) : (
          <>
            {quota.windows.some((window) => elapsed(window, now) !== null) ? (
              <>
                <Trans>Dashed line: time passed in the window</Trans>
                {" · "}
              </>
            ) : null}
            <time
              dateTime={quota.observedAt}
              title={exactTime(i18n, quota.observedAt)}
            >
              <Trans>Updated {updated}</Trans>
            </time>
          </>
        )}
      </p>
    </div>
  );
}

function WindowRow({ window, now }: { window: QuotaWindowDto; now: number }) {
  const { t, i18n } = useLingui();
  const { period, scope } = windowName(window.id);
  const periodLabel =
    period === "5h"
      ? t`5-hour`
      : period === "7d"
        ? t`Weekly`
        : window.durationMs === null
          ? period
          : duration(i18n, window.durationMs);
  const label = scope === undefined ? periodLabel : t`${periodLabel}, ${scope}`;
  const used = window.used;
  const passed = elapsed(window, now);
  const full = window.status === "exhausted" || (used !== null && used >= 1);
  const near = !full && (window.status === "warning" || (used ?? 0) >= 0.9);
  const percent =
    used === null
      ? "–"
      : new Intl.NumberFormat(i18n.locale, {
          style: "percent",
          maximumFractionDigits: 0,
        }).format(used);
  const passedTime =
    passed === null || window.durationMs === null
      ? ""
      : duration(i18n, passed * window.durationMs);
  const windowLength =
    window.durationMs === null ? "" : duration(i18n, window.durationMs);
  const resetsIn =
    window.resetsAt === null
      ? ""
      : formatRelative(i18n.locale, Date.parse(window.resetsAt) - now);
  const passedText =
    passed === null || window.durationMs === null
      ? undefined
      : t`${passedTime} of ${windowLength} passed`;
  const resets =
    window.resetsAt === null ? null : (
      <time dateTime={window.resetsAt} title={exactTime(i18n, window.resetsAt)}>
        <Trans>Resets {resetsIn}</Trans>
        <span className="sr-only">, {exactTime(i18n, window.resetsAt)}</span>
      </time>
    );
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[7.5rem_1fr_3rem_9rem]">
      <span className="text-muted-foreground">{label}</span>
      <span
        role={used === null ? undefined : "meter"}
        aria-hidden={used === null || undefined}
        aria-label={used === null ? undefined : t`${label} quota used`}
        aria-valuemin={used === null ? undefined : 0}
        aria-valuemax={used === null ? undefined : 100}
        aria-valuenow={
          used === null ? undefined : Math.round(Math.min(1, used) * 100)
        }
        aria-valuetext={
          used === null
            ? undefined
            : full
              ? t`${percent} used, limit reached`
              : near
                ? t`${percent} used, near the limit`
                : t`${percent} used`
        }
        className="relative order-3 col-span-2 block h-3 sm:order-none sm:col-span-1"
        title={passedText}
      >
        <span className="absolute inset-x-0 top-1/2 block h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-muted">
          <span
            className={cn(
              "block h-full rounded-full",
              full ? "bg-failed" : near ? "bg-attention" : "bg-foreground/60",
            )}
            style={{
              width: `${String(Math.round(Math.min(1, used ?? 0) * 100))}%`,
            }}
          />
        </span>
        {passed === null ? null : (
          <span
            aria-hidden
            className="absolute inset-y-0 border-l border-dashed border-foreground"
            style={{ left: `${String(Math.round(passed * 100))}%` }}
          />
        )}
        {passedText === undefined ? null : (
          <span className="sr-only">{passedText}</span>
        )}
      </span>
      <span
        className={cn(
          "text-right tabular-nums",
          full ? "text-failed" : near && "text-attention",
        )}
      >
        {used === null ? (
          <>
            <span aria-hidden>{percent}</span>
            <span className="sr-only">
              <Trans>Quota unavailable</Trans>
            </span>
          </>
        ) : (
          percent
        )}
        {full ? (
          <span className="sr-only">
            {" "}
            <Trans>limit reached</Trans>
          </span>
        ) : near ? (
          <span className="sr-only">
            {" "}
            <Trans>near the limit</Trans>
          </span>
        ) : null}
        {resets === null ? null : (
          <span className="text-xs text-muted-foreground sm:hidden">
            {" · "}
            {resets}
          </span>
        )}
      </span>
      <span className="hidden text-xs text-muted-foreground sm:block">
        {resets}
      </span>
    </li>
  );
}

function windowName(id: string): { period: string; scope?: string } {
  const claudeScope = /^7d:(.+)$/.exec(id)?.[1];
  const codexScope = /^(.+):(\d+(?:\.\d+)?[mhd])$/.exec(id);
  const scope = claudeScope ?? codexScope?.[1];
  const period = claudeScope === undefined ? (codexScope?.[2] ?? id) : "7d";
  if (scope === undefined) return { period };
  return {
    period,
    scope: scope
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" "),
  };
}

function elapsed(window: QuotaWindowDto, now: number): number | null {
  if (window.durationMs === null || window.resetsAt === null) return null;
  const left = Date.parse(window.resetsAt) - now;
  return Math.min(1, Math.max(0, 1 - left / window.durationMs));
}

function duration(i18n: I18n, ms: number): string {
  const unit = (value: number, kind: "minute" | "hour" | "day") =>
    new Intl.NumberFormat(i18n.locale, {
      style: "unit",
      unit: kind,
      unitDisplay: "short",
    }).format(value);
  if (ms >= 2 * DAY_MS) return unit(Math.round(ms / DAY_MS), "day");
  if (ms >= HOUR_MS) return unit(Math.round(ms / HOUR_MS), "hour");
  return unit(Math.max(1, Math.round(ms / 60_000)), "minute");
}

function exactTime(i18n: I18n, iso: string): string {
  return new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function money(i18n: I18n, amount: number): string {
  return new Intl.NumberFormat(i18n.locale, {
    style: "currency",
    currency: "USD",
  }).format(amount);
}
