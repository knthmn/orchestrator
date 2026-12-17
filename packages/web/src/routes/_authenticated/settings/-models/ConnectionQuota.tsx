import type { I18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ChevronRightIcon } from "lucide-react";
import { lazy, Suspense, useId, useState } from "react";

import { planForecast } from "@/components/monitoring/planForecast";
import {
  PlanNowBar,
  PlanStatus,
  useMinuteNow,
} from "@/components/monitoring/PlanQuota";
import { useQuotaWindowLabel } from "@/components/monitoring/quotaWindowLabel";
import { SkeletonRows } from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { ModelConnectionId } from "@/definitions/modelConnection.defn";
import type {
  ConnectionQuotaDto,
  QuotaWindowDto,
} from "@/definitions/modelQuota.defn";
const QuotaHistory = lazy(() => import("./QuotaHistory"));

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
              observedAt={quota.observedAt}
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
            <span>
              <Trans>
                Updated <RelativeTime date={new Date(quota.observedAt)} />
              </Trans>
            </span>{" "}
            <Link
              to="/monitoring/plans"
              className="ms-2 text-foreground underline-offset-2 hover:underline"
            >
              <Trans>History in Monitoring</Trans>
            </Link>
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
  observedAt,
}: {
  window: QuotaWindowDto;
  connectionId: ModelConnectionId;
  generation: string | null;
  observedAt: string | null;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const { t, i18n } = useLingui();
  const label = useQuotaWindowLabel()(window.id, window.durationMs);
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
  const reset = window.resetsAt === null ? null : Date.parse(window.resetsAt);
  const now = useMinuteNow();
  const forecast = planForecast(
    used === null || reset === null || window.durationMs === null
      ? null
      : {
          start: reset - window.durationMs,
          reset,
          used,
          at: Math.min(now, observedAt === null ? now : Date.parse(observedAt)),
        },
    now,
  );
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 @xl:grid-cols-[7.5rem_minmax(3rem,1fr)_3rem_15rem]">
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
      <span className="order-3 col-span-2 @xl:order-none @xl:col-span-1">
        <PlanNowBar forecast={forecast} label={label} />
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
      </span>
      <span className="order-4 col-span-2 text-xs @xl:order-none @xl:col-span-1">
        {used === null ? null : (
          <PlanStatus forecast={forecast} reset={reset} />
        )}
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

function money(i18n: I18n, amount: number): string {
  return new Intl.NumberFormat(i18n.locale, {
    style: "currency",
    currency: "USD",
  }).format(amount);
}
