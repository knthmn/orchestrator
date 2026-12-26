import { Trans } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import { Fact, Facts } from "@/components/page/Facts";
import { StateIndicator } from "@/components/page/StateIndicator";
import { RelativeTime } from "@/components/ui/relative-time";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { TriggerRunStatus } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";

import { ConnectionProblems } from "./ConnectionProblems";
import { ConnectionTabLink } from "./ConnectionTabLink";
import { type ConnectionAction, connectionTabs } from "./connectionTabs";
import { useConnectionLabels } from "./useConnectionLabels";

export function ConnectionOverview({
  integration,
  editable,
  onAction,
  onFocusLost,
}: {
  integration: IntegrationDto;
  editable: boolean;
  onAction: (action: ConnectionAction) => void;
  onFocusLost: () => void;
}) {
  const labels = useConnectionLabels();
  const fixed = useRef(false);
  const focusLost = useEffectEvent(onFocusLost);
  useEffect(() => {
    if (!fixed.current) return;
    fixed.current = false;
    if (document.activeElement === document.body) focusLost();
  }, [integration]);
  const account = labels.account(integration);
  const agent = integration.eventAgent;
  return (
    <div className="space-y-6">
      <ConnectionProblems
        integration={integration}
        editable={editable}
        onAction={onAction}
        onFixed={() => {
          fixed.current = true;
        }}
      />
      <Facts>
        <Fact label={<Trans>Service</Trans>}>
          {labels.serviceDetail(integration)}
        </Fact>
        <Fact label={<Trans>Account</Trans>}>
          <span className={account.known ? undefined : "text-muted-foreground"}>
            {account.label}
          </span>
        </Fact>
        {integration.account === null ? null : (
          <Fact label={<Trans>Owner</Trans>}>
            {integration.account.owner.name}
          </Fact>
        )}
        {connectionTabs(integration).includes("routing") ? (
          <Fact label={<Trans>Event agent</Trans>}>
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              {agent === null ? (
                <span className="text-muted-foreground">
                  <Trans>None</Trans>
                </span>
              ) : (
                <Link
                  to="/agents/$agentId"
                  params={{ agentId: agent.id }}
                  className="min-w-0 underline-offset-4 hover:underline"
                >
                  <AgentNameById agentId={agent.id} wrap />
                </Link>
              )}
              <ConnectionTabLink id={integration.id} tab="routing">
                {agent === null && editable ? (
                  <Trans>Choose in Routing</Trans>
                ) : (
                  <Trans>Routing</Trans>
                )}
              </ConnectionTabLink>
            </span>
          </Fact>
        ) : null}
        <LastEvent integration={integration} />
      </Facts>
    </div>
  );
}

function LastEvent({ integration }: { integration: IntegrationDto }) {
  const statusLabel = useRunStatusLabel();
  const inbound = integration.account?.inbound ?? null;
  if (integration.handlers.length === 0 && inbound === null) return null;
  const last = [
    ...integration.handlers.map((handler) => ({
      at: handler.lastRunAt,
      status: handler.lastRunStatus,
    })),
    { at: inbound?.lastNotificationAt ?? null, status: null },
  ]
    .flatMap(({ at, status }) => (at === null ? [] : [{ at, status }]))
    .toSorted((a, b) => b.at.getTime() - a.at.getTime())[0];
  return (
    <Fact label={<Trans>Last event</Trans>}>
      {last === undefined ? (
        <span className="text-muted-foreground">
          <Trans>None yet</Trans>
        </span>
      ) : (
        <span className="flex flex-wrap items-baseline gap-x-3">
          <RelativeTime date={last.at} />
          {last.status === null ? null : (
            <StateIndicator
              state={
                last.status === "failed"
                  ? "failed"
                  : last.status === "pending"
                    ? "working"
                    : "quiet"
              }
            >
              {statusLabel(
                TriggerRunStatus.nullable().catch(null).parse(last.status),
              )}
            </StateIndicator>
          )}
        </span>
      )}
    </Fact>
  );
}
