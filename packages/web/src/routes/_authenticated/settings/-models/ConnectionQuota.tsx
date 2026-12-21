import type { I18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { ClockIcon } from "lucide-react";

import { useQuotaWindowLabel } from "@/components/monitoring/quotaWindowLabel";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  ConnectionQuotaDto,
  QuotaWindowDto,
} from "@/definitions/modelQuota.defn";

export function ConnectionQuota({ quota }: { quota: ConnectionQuotaDto }) {
  const { t, i18n } = useLingui();
  const extraUsed =
    quota.extraUsage?.used == null ? "" : money(i18n, quota.extraUsage.used);
  const extraLimit =
    quota.extraUsage?.limit == null ? "" : money(i18n, quota.extraUsage.limit);
  const hasWindows = quota.windows.length > 0;
  return (
    <div className="@container/quota space-y-1 pt-1.5 text-xs">
      {hasWindows ? (
        <ul aria-label={t`Quota`} className="space-y-1">
          {quota.windows.map((window) => (
            <WindowRow
              key={`${window.id}:${quota.generation ?? null}`}
              window={window}
            />
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {quota.extraUsage === null ? null : (
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">
              <Trans>Extra usage</Trans>
            </span>{" "}
            <span className="text-muted-foreground">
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
          </p>
        )}
        {quota.observedAt === null ||
        (!hasWindows && quota.extraUsage === null) ? (
          <p className="text-muted-foreground">
            <Trans>No quota reading yet</Trans>
          </p>
        ) : (
          <p className="ms-auto inline-flex items-center gap-1 text-muted-foreground">
            <ClockIcon aria-hidden className="size-3 text-faint" />
            <Trans>
              <span className="sr-only">Updated</span>{" "}
              <RelativeTime date={new Date(quota.observedAt)} />
            </Trans>
          </p>
        )}
      </div>
    </div>
  );
}

function WindowRow({ window }: { window: QuotaWindowDto }) {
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
  const resets =
    window.resetsAt === null ? null : (
      <span>
        <Trans>
          Resets <RelativeTime date={new Date(window.resetsAt)} />
        </Trans>
      </span>
    );
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 @xs/quota:grid-cols-[3.5rem_minmax(2rem,1fr)_4.5rem_6rem]">
      <span className="[overflow-wrap:anywhere]">{label}</span>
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
        className="relative order-3 col-span-2 block h-3 @xs/quota:order-none @xs/quota:col-span-1"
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
          <Trans>{percent} used</Trans>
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
          <span className="block text-xs text-muted-foreground @xs/quota:hidden">
            {resets}
          </span>
        )}
      </span>
      <span className="hidden text-right text-xs text-muted-foreground @xs/quota:block">
        {resets}
      </span>
    </li>
  );
}

function money(i18n: I18n, amount: number): string {
  return new Intl.NumberFormat(i18n.locale, {
    style: "currency",
    currency: "USD",
  }).format(amount);
}
