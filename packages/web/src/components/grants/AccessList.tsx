import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { ActionsMenu } from "@/components/page/ActionsMenu";
import { Section } from "@/components/page/Section";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { InfoHint } from "@/components/ui/info-hint";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { GrantRecipientRef } from "@/definitions/grant.defn";
import type { ScopeActor, ScopeDto } from "@/definitions/scope.defn";

export interface AccessGrant {
  id: string;
  recipient: GrantRecipientRef;
  agentCount: number | null;
  grantedBy: ScopeActor | null;
  grantedAt: Date;
  level?: ReactNode;
}

export function AccessList({
  grants,
  agents,
  scopes,
  resourceName,
  emptyText,
  onAdd,
  onRevoke,
  onChangeLevel,
}: {
  grants: AccessGrant[];
  agents: Pick<AgentDto, "id" | "kind" | "scopeId">[];
  scopes: Pick<ScopeDto, "id" | "slug" | "name" | "color">[];
  resourceName: string;
  emptyText: ReactNode;
  onAdd: () => void;
  onRevoke: (grant: AccessGrant) => void;
  onChangeLevel?: ((grant: AccessGrant) => void) | undefined;
}) {
  const { t } = useLingui();
  return (
    <Section
      title={
        <span className="inline-flex items-center gap-1.5">
          <Trans>Access</Trans>
          <InfoHint label={t`Access`}>
            <Trans>
              Only the agents and scopes listed here can use it. A scope grant
              covers agents that join the scope later.
            </Trans>
          </InfoHint>
        </span>
      }
      count={grants.length}
      action={
        <Button variant="ghost" onClick={onAdd}>
          <PlusIcon aria-hidden />
          <Trans>Add access</Trans>
        </Button>
      }
    >
      {grants.length === 0 ? (
        <p className="border-y py-6 text-sm text-muted-foreground">
          {emptyText}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {grants.map((grant) => {
            const recipientName = grant.recipient.name;
            return (
              <li
                key={grant.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm"
              >
                <div className="min-w-0 flex-[1_1_16rem]">
                  <Recipient grant={grant} agents={agents} scopes={scopes} />
                </div>
                <div className="min-w-0 flex-[1_1_12rem]">
                  {grant.level === undefined ? null : (
                    <p className="truncate">{grant.level}</p>
                  )}
                  <p className="truncate text-xs text-muted-foreground">
                    {grant.grantedBy?.name ?? <Trans>Unknown</Trans>}
                    {", "}
                    <RelativeTime date={grant.grantedAt} />
                  </p>
                </div>
                <ActionsMenu
                  label={t`Access actions for ${recipientName} on ${resourceName}`}
                >
                  {onChangeLevel === undefined ? null : (
                    <DropdownMenuItem
                      onClick={() => {
                        onChangeLevel(grant);
                      }}
                    >
                      <Trans>Change level</Trans>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      onRevoke(grant);
                    }}
                  >
                    <Trans>Revoke access</Trans>
                  </DropdownMenuItem>
                </ActionsMenu>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

function Recipient({
  grant,
  agents,
  scopes,
}: {
  grant: AccessGrant;
  agents: Pick<AgentDto, "id" | "kind" | "scopeId">[];
  scopes: Pick<ScopeDto, "id" | "slug" | "name" | "color">[];
}) {
  const { recipient } = grant;
  const linkClass =
    "block truncate font-medium text-foreground underline decoration-muted-foreground/50 underline-offset-4 hover:decoration-foreground";
  if (recipient.kind === "scope") {
    const scope = scopes.find((item) => item.id === recipient.id);
    const count = grant.agentCount ?? 0;
    return (
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-6 shrink-0 items-center justify-center">
          <ScopeDot color={scope?.color} />
        </span>
        <span className="min-w-0">
          {scope === undefined ? (
            <span className="block truncate font-medium">{recipient.name}</span>
          ) : (
            <Link
              to="/scopes/$scope"
              params={{ scope: scope.slug }}
              className={linkClass}
            >
              {scope.name}
            </Link>
          )}
          <span className="block truncate text-xs text-muted-foreground">
            <Plural
              value={count}
              _0="Every agent in the scope, none yet"
              one="Every agent in the scope, now #"
              other="Every agent in the scope, now #"
            />
          </span>
        </span>
      </div>
    );
  }
  const agent = agents.find((item) => item.id === recipient.id);
  const scope = scopes.find((item) => item.id === agent?.scopeId);
  const scopeName = scope?.name ?? "";
  return (
    <div className="flex min-w-0 items-center gap-3">
      <AgentAvatar kind={agent?.kind} color={scope?.color} size={24} />
      <span className="min-w-0">
        {agent === undefined ? (
          <span className="block truncate font-medium">{recipient.name}</span>
        ) : (
          <Link
            to="/agents/$agentId"
            params={{ agentId: recipient.id }}
            className={linkClass}
          >
            {recipient.name}
          </Link>
        )}
        {scope === undefined ? null : (
          <span className="block truncate text-xs text-muted-foreground">
            <Trans>Agent in {scopeName}</Trans>
          </span>
        )}
      </span>
    </div>
  );
}
