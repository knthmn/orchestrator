import type { I18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { lazy, Suspense, useId, useState } from "react";

import { SkeletonRows } from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type {
  ConnectionQuotaDto,
  QuotaWindowDto,
} from "@/definitions/modelQuota.defn";
const QuotaHistory = lazy(() => import("./QuotaHistory"));

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function ConnectionQuota({ quota }: { quota: ConnectionQuotaDto }) {
  const { t, i18n } = useLingui();
  const extraUsed =
    quota.extraUsage?.used == null ? "" : money(i18n, quota.extraUsage.used);
  const extraLimit =
    quota.extraUsage?.limit == null ? "" : money(i18n, quota.extraUsage.limit);
  const hasReading = quota.windows.length > 0 || quota.extraUsage !== null;
  return (
    <div className="@container max-w-2xl space-y-3 border-t pt-3 text-sm">
      {hasReading ? (
        <ul aria-label={t`Quota`} className="space-y-2 @xl:space-y-1.5">
          {quota.windows.map((window) => (
            <WindowRow
              key={`${window.id}:${quota.generation ?? null}`}
              window={window}
              connectionId={quota.connectionId}
              generation={quota.generation ?? null}
            />
          ))}
          {quota.extraUsage === null ? null : (
            <li className="grid grid-cols-[1fr_auto] gap-x-3 @xl:grid-cols-[7.5rem_1fr]">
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
            <span className="block">
              <Trans>
                Updated <RelativeTime date={new Date(quota.observedAt)} />
              </Trans>
            </span>
          </>
        )}
      </p>
    </div>
  );
}

function WindowRow({
  window,
  connectionId,
  generation,
}: {
  window: QuotaWindowDto;
  connectionId: ModelConnectionId;
  generation: string | null;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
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
  const full = window.status === "exhausted" || (used !== null && used >= 1);
  const near = !full && (window.status === "warning" || (used ?? 0) >= 0.9);
  const percent =
    used === null
      ? "–"
      : new Intl.NumberFormat(i18n.locale, {
          style: "percent",
          maximumFractionDigits: 0,
        }).format(used);
  const resets =
    window.resetsAt === null ? null : (
      <span>
        <Trans>
          Resets <RelativeTime date={new Date(window.resetsAt)} />
        </Trans>
      </span>
    );
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 @xl:grid-cols-[7.5rem_minmax(3rem,1fr)_3rem_9rem]">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ms-1 h-auto min-h-8 max-w-full justify-self-start px-1 text-start whitespace-normal"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? t`Hide ${label} history` : t`Show ${label} history`}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <ChevronRightIcon
          aria-hidden
          className={open ? "rotate-90" : undefined}
        />
        {label}
      </Button>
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
        className="relative order-3 col-span-2 block h-3 @xl:order-none @xl:col-span-1"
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
          <span className="block text-xs text-muted-foreground @xl:hidden">
            {resets}
          </span>
        )}
      </span>
      <span className="hidden text-xs text-muted-foreground @xl:block">
        {resets}
      </span>
      <div
        id={panelId}
        hidden={!open}
        className="order-last col-span-full min-w-0 pb-3"
      >
        {open ? (
          <Suspense
            fallback={
              <SkeletonRows
                rows={1}
                variant="compact"
                label={t`Loading quota history…`}
              />
            }
          >
            <QuotaHistory
              input={{
                connectionId,
                generation,
                window: window.id,
                reset: window.resetsAt,
              }}
            />
          </Suspense>
        ) : null}
      </div>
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

function money(i18n: I18n, amount: number): string {
  return new Intl.NumberFormat(i18n.locale, {
    style: "currency",
    currency: "USD",
  }).format(amount);
}
