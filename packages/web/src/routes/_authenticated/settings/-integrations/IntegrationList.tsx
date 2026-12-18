import { Trans, useLingui } from "@lingui/react/macro";
import { useRef } from "react";

import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import { clampPage, type ListSort } from "@/components/page/listSearch";
import { EmptyState } from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { useStableOrder } from "@/components/page/useStableOrder";
import { ScopeLink } from "@/components/scope/ScopeLink";
import type {
  ExternalIdentityDto,
  IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import { inboundStopped } from "./InboundMail";
import { PeopleList } from "./PeopleList";

export const integrationSortKeys = ["name", "scope", "state"] as const;
type SortKey = (typeof integrationSortKeys)[number];
const pageSize = 20;
const getId = (row: IntegrationDto) => row.id;

export function IntegrationList({
  integrations,
  scopeIds,
  scopes,
  identities,
  query = "",
  sort = { key: "name", direction: "asc" },
  page,
  onPage,
  onSort,
}: {
  integrations: IntegrationDto[];
  scopeIds?: ReadonlySet<string> | undefined;
  scopes: ScopeDto[];
  identities: ExternalIdentityDto[];
  query?: string | undefined;
  sort?: ListSort<SortKey> | undefined;
  page?: number | undefined;
  onPage: (page: number) => void;
  onSort: (key: SortKey) => void;
}) {
  const { t } = useLingui();
  const ref = useRef<HTMLTableElement>(null);
  const byId = new Map(scopes.map((scope) => [scope.id, scope]));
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
  const matches = integrations.filter(
    (item) =>
      (scopeIds === undefined || scopeIds.has(item.scopeId)) &&
      [
        item.name,
        mode(item),
        byId.get(item.scopeId)?.name,
        item.agent?.name,
        item.fallbackAgent?.name,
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
    sort.key === "scope"
      ? (byId.get(item.scopeId)?.name ?? "")
      : sort.key === "state"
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
              id: "owner",
              header: t`Scope`,
              sortKey: "scope",
              className: "w-32",
              cell: (item) => {
                const owner = byId.get(item.scopeId);
                return owner ? <ScopeLink scope={owner} /> : null;
              },
            },
            {
              id: "fallback",
              header: t`Fallback agent`,
              visibleFrom: "lg",
              className: "w-32",
              cell: (item) =>
                item.agent ? (
                  <Trans>Agent connection</Trans>
                ) : item.fallbackAgent === null ? (
                  <StateIndicator state="attention">
                    <Trans>None</Trans>
                  </StateIndicator>
                ) : (
                  item.fallbackAgent.name
                ),
            },
            {
              id: "state",
              header: t`State`,
              sortKey: "state",
              keepOnMobile: true,
              className: "w-40",
              cell: (item) => (
                <div className="flex flex-col items-start gap-0.5">
                  {states(item).map(({ label, tone }) => (
                    <StateIndicator key={label} state={tone}>
                      <span className="whitespace-normal">{label}</span>
                    </StateIndicator>
                  ))}
                  {item.agent === null && item.fallbackAgent === null ? (
                    <span className="@min-[44rem]:hidden">
                      <StateIndicator state="attention">
                        <span className="whitespace-normal">
                          <Trans>No fallback agent</Trans>
                        </span>
                      </StateIndicator>
                    </span>
                  ) : null}
                </div>
              ),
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
          scopes={scopes}
        />
      </div>
    </div>
  );
}
