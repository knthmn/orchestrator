import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  GMAIL_LABEL_SCOPE,
  GMAIL_READ_SCOPE,
} from "@/definitions/google/google";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";
import { effectiveDefault } from "@/lib/scopeTree";

import { useStartLink } from "./AccountConnection";

export function inboundStopped(account: OAuthAccountDto): boolean {
  return (
    account.inbound !== null &&
    account.reconnectRequiredAt === null &&
    account.inbound.error !== null
  );
}

function linkClass() {
  return "text-foreground underline underline-offset-2";
}

export function InboundMail({
  integration,
  account,
  scopes,
}: {
  integration: IntegrationDto;
  account: OAuthAccountDto;
  scopes: ScopeDto[];
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const reconnect = useStartLink(integration.id);
  const isOwner = session.data?.user.id === account.owner.id;
  const change = useMutation(
    orpc.oauth.setInbound.mutationOptions({
      onSettled: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
      },
    }),
  );
  if (account.provider !== "google") return null;
  const inbound = account.inbound;
  const ownerName = account.owner.name;
  const appName = account.appName;
  const run = (action: "enable" | "disable" | "retry") => {
    change.mutate({ integrationId: integration.id, action });
  };
  const button = (action: "enable" | "disable" | "retry", label: ReactNode) =>
    isOwner ? (
      <Button
        variant="outline"
        size="sm"
        isPending={change.isPending && change.variables.action === action}
        onClick={() => {
          run(action);
        }}
      >
        {label}
      </Button>
    ) : undefined;
  const defaultAgentId = effectiveDefault(scopes, integration.scopeId)?.agentId;
  const agent = agents.data?.agents.find((row) => row.id === defaultAgentId);
  const agentName = agent?.name ?? "";
  const wakes =
    agent === undefined ? (
      <Trans>New mail wakes thread owners only.</Trans>
    ) : (
      <Trans>
        New mail wakes{" "}
        <Link
          to="/agents/$agentId"
          params={{ agentId: agent.id }}
          className="underline underline-offset-2"
        >
          {agentName}
        </Link>
        .
      </Trans>
    );
  const appLink = (
    <Link to="/settings/oauth-apps" className={linkClass()}>
      {appName}
    </Link>
  );
  const failure =
    change.isError &&
    isDefinedError(change.error) &&
    change.error.code === "INBOUND_UNAVAILABLE"
      ? change.error.data.message
      : change.isError
        ? t`Inbound mail could not be changed. Try again.`
        : undefined;
  const readable =
    account.grantedScopes.includes(GMAIL_READ_SCOPE) ||
    account.grantedScopes.includes(GMAIL_LABEL_SCOPE);
  const body = ((): { action?: ReactNode; content: ReactNode } => {
    if (inbound === null) {
      if (!account.pushReady)
        return {
          content: (
            <p className="text-sm text-muted-foreground">
              <Trans>Off. Set up Gmail push on {appLink} first.</Trans>
            </p>
          ),
        };
      if (!readable)
        return {
          action: isOwner ? (
            <Button
              variant="outline"
              size="sm"
              isPending={reconnect.isPending}
              onClick={() => {
                reconnect.mutate({ integrationId: integration.id });
              }}
            >
              <Trans>Reconnect to grant</Trans>
            </Button>
          ) : undefined,
          content: (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Off. Needs the Gmail permission View your email messages and
                settings.
              </Trans>
            </p>
          ),
        };
      return {
        action: button("enable", <Trans>Turn on</Trans>),
        content: (
          <p className="text-sm text-muted-foreground">
            <Trans>Off. New mail does not wake agents.</Trans>
          </p>
        ),
      };
    }
    const off = button("disable", <Trans>Turn off</Trans>);
    if (account.reconnectRequiredAt !== null)
      return {
        action: off,
        content: (
          <p className="text-sm text-muted-foreground">
            <Trans>Paused until {ownerName} reconnects.</Trans> {wakes}
          </p>
        ),
      };
    const last = inbound.lastNotificationAt;
    const since = last ?? inbound.enabledAt;
    const stale = inbound.stale;
    const status = (
      <p className="text-sm">
        <Trans>On.</Trans> {wakes}{" "}
        <span className="text-muted-foreground">
          {last === null ? (
            <Trans>No notifications yet.</Trans>
          ) : (
            <Trans>
              Last notification <RelativeTime date={last} />.
            </Trans>
          )}
        </span>
      </p>
    );
    return {
      action: off,
      content: (
        <div className="space-y-2 text-sm">
          {inbound.error === null ? status : null}
          {inbound.error === null || inbound.errorAt === null ? null : (
            <div className="space-y-2">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StateIndicator state="attention">
                  <Trans>Inbound stopped</Trans>
                </StateIndicator>
                <span className="text-muted-foreground">
                  {inbound.error} <RelativeTime date={inbound.errorAt} />
                </span>
              </p>
              {button("retry", <Trans>Retry</Trans>)}
            </div>
          )}
          {stale ? (
            <div className="space-y-1">
              <StateIndicator state="attention">
                <Trans>No recent notifications</Trans>
              </StateIndicator>
              <p className="max-w-prose text-muted-foreground">
                <Trans>
                  The watch is active, but Google has sent nothing since{" "}
                  <RelativeTime date={since} />. Check the push subscription of{" "}
                  {appLink}.
                </Trans>
              </p>
            </div>
          ) : null}
          {inbound.gap === null ? null : (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <StateIndicator state="attention">
                <Trans>Mail skipped</Trans>
              </StateIndicator>
              <span className="text-muted-foreground">
                <Trans>
                  Mail received from <RelativeTime date={inbound.gap.from} /> to{" "}
                  <RelativeTime date={inbound.gap.to} /> did not wake agents.
                  Agents can still search it.
                </Trans>
              </span>
            </p>
          )}
        </div>
      ),
    };
  })();
  return (
    <Section title={<Trans>Inbound mail</Trans>} action={body.action}>
      {body.content}
      {failure === undefined ? null : (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {failure}
        </p>
      )}
      {reconnect.isError ? (
        <p role="alert" className="mt-2 text-sm text-destructive">
          <Trans>Sign-in could not start. Try again.</Trans>
        </p>
      ) : null}
    </Section>
  );
}
