import { Trans } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { client, orpc } from "@/lib/orpc";

import {
  type ConnectionAttention,
  connectionAttention,
} from "./connectionAttention";
import { ConnectionTabLink } from "./ConnectionTabLink";
import type { ConnectionAction } from "./connectionTabs";
import { useConnectionLabels } from "./useConnectionLabels";

export function ConnectionProblems({
  integration,
  editable,
  onAction,
  onFixed,
}: {
  integration: IntegrationDto;
  editable: boolean;
  onAction: (action: ConnectionAction) => void;
  onFixed: () => void;
}) {
  const problems = connectionAttention(integration);
  if (problems.length === 0) return null;
  return (
    <ul className="divide-y border-b">
      {problems.map((problem) => (
        <Problem
          key={problem}
          problem={problem}
          integration={integration}
          editable={editable}
          onAction={onAction}
          onFixed={onFixed}
        />
      ))}
    </ul>
  );
}

function Problem({
  problem,
  integration,
  editable,
  onAction,
  onFixed,
}: {
  problem: ConnectionAttention;
  integration: IntegrationDto;
  editable: boolean;
  onAction: (action: ConnectionAction) => void;
  onFixed: () => void;
}) {
  const { attention } = useConnectionLabels();
  const queryClient = useQueryClient();
  const refresh = {
    onError: () =>
      queryClient.invalidateQueries({ queryKey: orpc.integrations.key() }),
    onSuccess: () => {
      onFixed();
      return queryClient.invalidateQueries({
        queryKey: orpc.integrations.key(),
      });
    },
  };
  const retryInbound = useMutation(
    orpc.oauth.setInbound.mutationOptions(refresh),
  );
  const resume = useMutation({
    mutationFn: () =>
      Promise.all(
        integration.handlers.flatMap(({ paused, triggerId }) =>
          paused && triggerId !== null
            ? [client.triggers.resume({ triggerId })]
            : [],
        ),
      ),
    ...refresh,
  });
  const service = integration.kindName;
  const { account } = integration;
  const failed = integration.handlers.find(
    (handler) => handler.lastRunStatus === "failed",
  );
  const rejected = integration.handlers.find(
    (handler) => handler.lastEventRejected,
  );
  const button = (label: ReactNode, onClick: () => void, isPending = false) => (
    <Button variant="outline" size="sm" isPending={isPending} onClick={onClick}>
      {label}
    </Button>
  );
  const { text, action } = ((): { text: ReactNode; action?: ReactNode } => {
    switch (problem) {
      case "credential":
        return {
          text: (
            <Trans>
              Agents cannot use this connection until you add a credential.
            </Trans>
          ),
          action: button(<Trans>Add credential</Trans>, () => {
            onAction("edit");
          }),
        };
      case "reconnect": {
        const owner = account?.owner.name ?? "";
        return {
          text:
            account?.reconnectRequiredAt == null ? null : (
              <Trans>
                The provider rejected this connection{" "}
                <RelativeTime date={account.reconnectRequiredAt} />. Agent
                commands with this account fail until {owner} reconnects it.
              </Trans>
            ),
        };
      }
      case "signing-secret":
        return integration.kind === "notion"
          ? {
              text: (
                <Trans>
                  Register the webhook address in Notion and verify the
                  subscription. Events are rejected until then.
                </Trans>
              ),
              action: (
                <ConnectionTabLink id={integration.id} tab="configuration">
                  <Trans>Webhook address</Trans>
                </ConnectionTabLink>
              ),
            }
          : {
              text: (
                <Trans>
                  {service} events are rejected until you add the signing
                  secret.
                </Trans>
              ),
              action: button(<Trans>Add signing secret</Trans>, () => {
                onAction("edit");
              }),
            };
      case "signing-secret-ignored":
        return {
          text:
            integration.signingSecretIgnoredAt === null ? null : (
              <Trans>
                {service} sent a new signing secret{" "}
                <RelativeTime date={integration.signingSecretIgnoredAt} />.
                Events signed with it are rejected. Reset the old one, then send
                the new one again from {service}.
              </Trans>
            ),
          action: button(<Trans>Reset signing secret</Trans>, () => {
            onAction("reset-signing-secret");
          }),
        };
      case "inbound-stopped":
        return {
          text: (
            <>
              {account?.inbound?.error}{" "}
              {account?.inbound?.errorAt == null ? null : (
                <RelativeTime date={account.inbound.errorAt} />
              )}
            </>
          ),
          action: editable
            ? button(
                <Trans>Retry</Trans>,
                () => {
                  retryInbound.mutate({
                    integrationId: integration.id,
                    action: "retry",
                  });
                },
                retryInbound.isPending,
              )
            : undefined,
        };
      case "events-paused":
        return {
          text: (
            <Trans>
              {service} events are refused and wake nobody while paused.
            </Trans>
          ),
          action: button(
            <Trans>Resume events</Trans>,
            () => {
              resume.mutate();
            },
            resume.isPending,
          ),
        };
      case "event-failed":
        return {
          text:
            failed?.lastRunAt == null ? null : (
              <Trans>
                The last {service} event failed{" "}
                <RelativeTime date={failed.lastRunAt} />. This clears when a
                later event does not fail.
              </Trans>
            ),
          action: (
            <ConnectionTabLink id={integration.id} tab="events">
              <Trans>See events</Trans>
            </ConnectionTabLink>
          ),
        };
      case "event-rejected":
        return {
          text:
            rejected?.lastRunAt == null ? null : (
              <Trans>
                The last {service} event was rejected{" "}
                <RelativeTime date={rejected.lastRunAt} />. This clears when a
                later event passes verification.
              </Trans>
            ),
          action: (
            <ConnectionTabLink id={integration.id} tab="events">
              <Trans>See events</Trans>
            </ConnectionTabLink>
          ),
        };
    }
  })();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0">
      <div className="min-w-0 grow basis-72 space-y-1">
        <StateIndicator
          state={
            problem === "event-failed" || problem === "event-rejected"
              ? "failed"
              : "attention"
          }
        >
          {attention[problem]}
        </StateIndicator>
        <p className="max-w-prose text-sm text-muted-foreground">{text}</p>
        {retryInbound.isError || resume.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {isDefinedError(retryInbound.error) &&
            retryInbound.error.code === "INBOUND_UNAVAILABLE" ? (
              retryInbound.error.data.message
            ) : (
              <Trans>It could not be changed. Try again.</Trans>
            )}
          </p>
        ) : null}
      </div>
      {action}
    </li>
  );
}
