import { Trans, useLingui } from "@lingui/react/macro";
import { useRef } from "react";

import { AgentName, useAgentLabels } from "@/components/agent/AgentName";
import { AccessSummary } from "@/components/grants/AccessSummary";
import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import { clampPage, type ListSort } from "@/components/page/listSearch";
import { EmptyState } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { useStableOrder } from "@/components/page/useStableOrder";
import type {
  ExternalIdentityDto,
  IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import type { IdentityLinkResult } from "./identityLinkResult";
import { inboundStopped } from "./InboundMail";
import { PeopleList } from "./PeopleList";

export const integrationSortKeys = ["name", "state"] as const;
type SortKey = (typeof integrationSortKeys)[number];
const pageSize = 20;
const getId = (row: IntegrationDto) => row.id;

export function IntegrationList({
  integrations,
  scopeIds,
  agentIds,
  scopes,
  identities,
  identityLink,
  query = "",
  sort = { key: "name", direction: "asc" },
  page,
  onPage,
  onSort,
}: {
  integrations: IntegrationDto[];
  scopeIds?: ReadonlySet<string> | undefined;
  agentIds?: ReadonlySet<string> | undefined;
  scopes: ScopeDto[];
  identities: ExternalIdentityDto[];
  identityLink?: IdentityLinkResult | undefined;
  query?: string | undefined;
  sort?: ListSort<SortKey> | undefined;
  page?: number | undefined;
  onPage: (page: number) => void;
  onSort: (key: SortKey) => void;
}) {
  const { t } = useLingui();
  const { label, identity } = useAgentLabels();
  const ref = useRef<HTMLTableElement>(null);
  const oauthMode = (appName: string) => t`OAuth account, ${appName}`;
  const mode = (item: IntegrationDto) =>
    item.kind === "github"
      ? item.authMode === "github_app"
        ? t`GitHub App`
        : t`GitHub personal access token`
      : item.kind === "notion"
        ? t`Notion internal connection`
        : item.account !== null
          ? oauthMode(item.account.appName)
          : item.kind === "gitlab"
            ? t`GitLab access token`
            : item.kind === "plane"
              ? t`Plane personal access token`
              : item.kindName;
  const needle = query.trim().toLocaleLowerCase();
  const filtered = (scopeIds?.size ?? 0) > 0 || (agentIds?.size ?? 0) > 0;
  const matches = integrations.filter(
    (item) =>
      (!filtered ||
        item.grants.some((grant) =>
          grant.recipient.kind === "scope"
            ? scopeIds?.has(grant.recipient.id) === true
            : agentIds?.has(grant.recipient.id) === true,
        )) &&
      [
        item.name,
        mode(item),
        item.eventAgent ? label(item.eventAgent.id) : undefined,
        ...item.grants.map(({ recipient }) =>
          recipient.kind === "agent" ? label(recipient.id) : recipient.name,
        ),
      ].some((value) => value?.toLocaleLowerCase().includes(needle)),
  );
  const states = (item: IntegrationDto) => {
    if (item.account !== null && inboundStopped(item.account))
      return [{ label: t`Inbound mail stopped`, tone: "attention" as const }];
    if (item.account !== null)
      return item.account.reconnectRequiredAt === null
        ? [{ label: t`Connected`, tone: "quiet" as const }]
        : [{ label: t`Reconnect required`, tone: "attention" as const }];
    const attention = [];
    if (!item.credential?.valueSet) attention.push(t`Needs credential`);
    if (item.signingSecretDescription !== null && !item.signingSecret?.valueSet)
      attention.push(t`Missing signing secret`);
    if (item.signingSecretIgnoredAt !== null)
      attention.push(t`New signing secret ignored`);
    return attention.length
      ? attention.map((label) => ({ label, tone: "attention" as const }))
      : [{ label: t`Credential set`, tone: "quiet" as const }];
  };
  const sortValue = (item: IntegrationDto) =>
    sort.key === "state"
      ? states(item)
          .map((state) => state.label)
          .join(" ")
      : item.name;
  const ordered = useStableOrder({
    rows: matches,
    getId,
    orderKey: JSON.stringify([
      sort.key,
      sort.direction,
      scopeIds === undefined ? null : [...scopeIds],
      agentIds === undefined ? null : [...agentIds],
      needle,
    ]),
    sort: (rows) =>
      rows.toSorted(
        (a, b) =>
          (sortValue(a).localeCompare(sortValue(b)) ||
            a.id.localeCompare(b.id)) * (sort.direction === "asc" ? 1 : -1),
      ),
  });
  const current = clampPage(page, matches.length, pageSize);
  if (!matches.length)
    return (
      <EmptyState
        title={
          integrations.length ? (
            <Trans>No matching integrations.</Trans>
          ) : (
            <Trans>No integrations yet.</Trans>
          )
        }
      />
    );
  return (
    <div className="space-y-6">
      <div>
        <DataTable
          caption={t`Integrations`}
          focusRef={ref}
          rows={ordered.rows.slice(
            (current - 1) * pageSize,
            current * pageSize,
          )}
          getRowId={getId}
          sort={sort}
          onSort={onSort}
          columns={[
            {
              id: "name",
              header: t`Connection`,
              sortKey: "name",
              keepOnMobile: true,
              cell: (item) => (
                <PrimaryCell
                  name={item.name}
                  secondary={mode(item)}
                  link={{
                    to: "/settings/integrations/$integrationId",
                    params: { integrationId: item.id },
                  }}
                />
              ),
            },
            {
              id: "access",
              header: t`Access`,
              className: "w-1/3",
              cell: (item) => (
                <AccessSummary
                  agentLabel={label}
                  grants={item.grants}
                  scopes={scopes}
                />
              ),
            },
            {
              id: "event",
              header: t`Event agent`,
              visibleFrom: "xl",
              className: "w-40",
              cell: ({ eventAgent }) => {
                if (eventAgent === null)
                  return (
                    <span className="text-muted-foreground">
                      <Trans>None</Trans>
                    </span>
                  );
                const agent = identity(eventAgent.id);
                return agent ? (
                  <AgentName {...agent} stacked />
                ) : (
                  label(eventAgent.id)
                );
              },
            },
            {
              id: "state",
              header: t`State`,
              sortKey: "state",
              keepOnMobile: true,
              className: "w-52",
              cell: (item) => <States states={states(item)} />,
            },
          ]}
        />
        <TableFooter
          page={current}
          pageSize={pageSize}
          total={matches.length}
          onPage={onPage}
          tableRef={ref}
          stale={ordered.stale}
          onResort={ordered.resort}
        />
      </div>
      <div id="integration-people" className="scroll-mt-6">
        <PeopleList
          integrations={matches}
          identities={identities}
          identityLink={identityLink}
        />
      </div>
    </div>
  );
}

function States({
  states,
}: {
  states: { label: string; tone: "attention" | "quiet" }[];
}) {
  const [first, ...rest] = states;
  if (first === undefined) return null;
  return (
    <span
      className="flex min-w-0 items-center gap-1.5"
      title={states.map((state) => state.label).join(", ")}
    >
      <span className="min-w-0 truncate">
        <StateIndicator state={first.tone}>{first.label}</StateIndicator>
      </span>
      {rest.length === 0 ? null : (
        <span className="shrink-0 text-xs text-muted-foreground">
          +{rest.length}
        </span>
      )}
    </span>
  );
}
