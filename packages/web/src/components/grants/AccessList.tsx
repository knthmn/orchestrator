import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ClockIcon, PlusIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { AgentNameById, useAgentLabels } from "@/components/agent/AgentName";
import { ActionsMenu } from "@/components/page/ActionsMenu";
import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import { ListSearch } from "@/components/page/ListToolbar";
import { Section } from "@/components/page/Section";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { InfoHint } from "@/components/ui/info-hint";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentDto } from "@/definitions/agent.defn";
import type { GrantRecipientRef } from "@/definitions/grant.defn";
import type { ScopeActor, ScopeDto } from "@/definitions/scope.defn";

const ACCESS_PAGE_SIZE = 10;

const ORDER: Record<GrantRecipientRef["kind"], number> = {
  scope: 0,
  agent: 1,
  trigger: 2,
};

export interface AccessGrant {
  id: string;
  recipient: GrantRecipientRef;
  isWebhook?: boolean;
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
  readOnly = false,
}: {
  grants: AccessGrant[];
  agents: Pick<AgentDto, "id" | "kind" | "scopeId">[];
  scopes: Pick<ScopeDto, "id" | "slug" | "name" | "color">[];
  resourceName: string;
  emptyText: ReactNode;
  onAdd: () => void;
  onRevoke: (grant: AccessGrant) => void;
  onChangeLevel?: ((grant: AccessGrant) => void) | undefined;
  readOnly?: boolean;
}) {
  const { t } = useLingui();
  const { label } = useAgentLabels();
  const recipientLabel = ({ recipient }: AccessGrant) =>
    recipient.kind === "agent" ? label(recipient.id) : recipient.name;
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const needle = query.trim().toLocaleLowerCase();
  const sorted = grants.toSorted(
    (a, b) =>
      ORDER[a.recipient.kind] - ORDER[b.recipient.kind] ||
      recipientLabel(a).localeCompare(recipientLabel(b)),
  );
  const matches = sorted.filter((grant) =>
    recipientLabel(grant).toLocaleLowerCase().includes(needle),
  );
  const current = clampPage(page, matches.length, ACCESS_PAGE_SIZE);
  const large = grants.length > ACCESS_PAGE_SIZE;
  const visible = large
    ? matches.slice(
        (current - 1) * ACCESS_PAGE_SIZE,
        current * ACCESS_PAGE_SIZE,
      )
    : sorted;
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
        readOnly ? undefined : (
          <Button variant="ghost" onClick={onAdd}>
            <PlusIcon aria-hidden />
            <Trans>Add access</Trans>
          </Button>
        )
      }
    >
      {grants.length === 0 ? (
        <p className="border-y py-6 text-sm text-muted-foreground">
          {emptyText}
        </p>
      ) : (
        <div className="space-y-3">
          {large ? (
            <ListSearch
              value={query}
              label={t`Search access`}
              placeholder={t`Search scopes and agents`}
              onChange={(value) => {
                setQuery(value);
                setPage(1);
              }}
            />
          ) : null}
          {visible.length === 0 ? (
            <p className="border-y py-6 text-sm text-muted-foreground">
              <Trans>No scope or agent matches the search.</Trans>
            </p>
          ) : (
            <ul className="divide-y border-y">
              {visible.map((grant) => {
                const recipientName = recipientLabel(grant);
                return (
                  <li
                    key={grant.id}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3 text-sm"
                  >
                    <div className="min-w-0 flex-[1_1_16rem]">
                      <Recipient
                        grant={grant}
                        agents={agents}
                        scopes={scopes}
                      />
                    </div>
                    <div className="min-w-0 flex-[1_1_12rem]">
                      {grant.level === undefined ? null : (
                        <p className="truncate">{grant.level}</p>
                      )}
                      <p className="truncate text-xs text-muted-foreground">
                        {grant.grantedBy?.kind === "agent" ? (
                          <AgentNameById
                            agentId={grant.grantedBy.id}
                            className="max-w-[65%]"
                          />
                        ) : (
                          (grant.grantedBy?.name ?? <Trans>Unknown</Trans>)
                        )}
                        {", "}
                        <RelativeTime date={grant.grantedAt} />
                      </p>
                    </div>
                    {readOnly ? null : (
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
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {large && matches.length > ACCESS_PAGE_SIZE ? (
            <TableFooter
              page={current}
              pageSize={ACCESS_PAGE_SIZE}
              total={matches.length}
              onPage={setPage}
            />
          ) : null}
        </div>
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
  const { recipient, isWebhook } = grant;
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
        <span className="flex min-w-0 items-baseline gap-1.5">
          {scope === undefined ? (
            <span className="truncate font-medium">{recipient.name}</span>
          ) : (
            <Link
              to="/scopes/$scope"
              params={{ scope: scope.slug }}
              className={linkClass.replace("block ", "")}
            >
              {scope.name}
            </Link>
          )}
          <span className="shrink-0 text-muted-foreground">
            <Plural value={count} one="(# agent)" other="(# agents)" />
          </span>
        </span>
      </div>
    );
  }
  if (recipient.kind === "trigger") {
    return (
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-6 shrink-0 items-center justify-center">
          <ClockIcon aria-hidden className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0">
          <Link
            to={
              isWebhook
                ? "/settings/integrations/webhooks/$triggerId"
                : "/triggers/$triggerId"
            }
            params={{ triggerId: recipient.id }}
            className={linkClass}
          >
            {recipient.name}
          </Link>
          <span className="block truncate text-xs text-muted-foreground">
            {isWebhook ? (
              <Trans>Webhook made by people</Trans>
            ) : (
              <Trans>Trigger made by people</Trans>
            )}
          </span>
        </span>
      </div>
    );
  }
  const agent = agents.find((item) => item.id === recipient.id);
  const scope = scopes.find((item) => item.id === agent?.scopeId);
  const name = <AgentNameById agentId={recipient.id} stacked />;
  return (
    <div className="flex min-w-0 items-center gap-3">
      <AgentAvatar kind={agent?.kind} color={scope?.color} size={24} />
      <span className="min-w-0">
        {agent === undefined ? (
          name
        ) : (
          <Link
            to="/agents/$agentId"
            params={{ agentId: recipient.id }}
            className={linkClass}
          >
            {name}
          </Link>
        )}
      </span>
    </div>
  );
}
