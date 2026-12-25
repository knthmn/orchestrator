import { Trans, useLingui } from "@lingui/react/macro";
import type { RefObject } from "react";

import { WakesSummary } from "@/components/agent/WakesSummary";
import { DataTable, PrimaryCell } from "@/components/page/DataTable";
import { StateIndicator } from "@/components/page/StateIndicator";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";

import { webhookStates } from "./webhookState";

export function WebhookList({
  webhooks,
  tableRef,
}: {
  webhooks: readonly TriggerDto[];
  tableRef: RefObject<HTMLTableElement | null>;
}) {
  const { t } = useLingui();
  return (
    <DataTable
      caption={t`Webhooks`}
      rows={webhooks}
      getRowId={(webhook) => webhook.id}
      focusRef={tableRef}
      columns={[
        {
          id: "name",
          header: t`Webhook`,
          keepOnMobile: true,
          cell: (webhook) => (
            <div className="min-w-0 @max-[44rem]:py-1.5 pointer-coarse:[&>a]:min-h-11">
              <PrimaryCell
                name={webhook.name}
                link={{
                  to: "/settings/integrations/webhooks/$triggerId",
                  params: { triggerId: webhook.id },
                }}
              />
              <div className="text-xs text-muted-foreground @min-[44rem]:hidden pointer-coarse:[&_button]:min-h-6">
                <WakesSummary targets={webhook.targets} compact />
                <LastRequest webhook={webhook} compact />
              </div>
            </div>
          ),
        },
        {
          id: "wakes",
          header: t`Wakes`,
          visibleFrom: "lg",
          className: "w-48",
          cell: (webhook) => <WakesSummary targets={webhook.targets} />,
        },
        {
          id: "last",
          header: t`Last request`,
          visibleFrom: "lg",
          className: "w-32",
          cell: (webhook) => <LastRequest webhook={webhook} />,
        },
        {
          id: "state",
          header: t`State`,
          keepOnMobile: true,
          className: "w-32",
          cell: (webhook) => <WebhookState webhook={webhook} />,
        },
      ]}
    />
  );
}

function LastRequest({
  webhook,
  compact = false,
}: {
  webhook: TriggerDto;
  compact?: boolean;
}) {
  const label = useRunStatusLabel();
  const requestedAt = webhook.webhook?.lastRequestAt ?? null;
  if (requestedAt === null)
    return (
      <span className="text-muted-foreground">
        {compact ? <Trans>No requests yet</Trans> : <Trans>None yet</Trans>}
      </span>
    );
  const outcome = label(webhook.webhook?.lastRequestStatus ?? "pending");
  return compact ? (
    <p>
      <RelativeTime date={requestedAt} />
      {", "}
      <span className="lowercase">{outcome}</span>
    </p>
  ) : (
    <div>
      <RelativeTime date={requestedAt} />
      <p className="text-xs text-muted-foreground">{outcome}</p>
    </div>
  );
}

function WebhookState({ webhook }: { webhook: TriggerDto }) {
  return (
    <span className="flex flex-col items-start gap-1">
      {webhookStates(webhook).map((state) =>
        state === "failing" ? (
          <StateIndicator key={state} state="failed">
            <Trans>Failing</Trans>
          </StateIndicator>
        ) : state === "key-missing" ? (
          <StateIndicator key={state} state="attention">
            <Trans>Key missing</Trans>
          </StateIndicator>
        ) : (
          <StateIndicator key={state} state="quiet">
            <Trans>Paused</Trans>
          </StateIndicator>
        ),
      )}
    </span>
  );
}
