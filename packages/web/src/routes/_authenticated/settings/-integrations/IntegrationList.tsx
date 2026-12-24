import { Trans, useLingui } from "@lingui/react/macro";
import { cn } from "cn";
import { useRef } from "react";

import { useAgentLabels } from "@/components/agent/AgentName";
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
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import {
  CONNECTION_ATTENTION,
  type ConnectionAttention,
  connectionAttention,
} from "./connectionAttention";
import { connectionService, useConnectionLabels } from "./useConnectionLabels";

export const integrationSortKeys = ["name", "problem"] as const;
type SortKey = (typeof integrationSortKeys)[number];
const pageSize = 20;
const getId = (row: IntegrationDto) => row.id;

export function IntegrationList({
  integrations,
  scopeIds,
  agentIds,
  services = [],
  problems = [],
  scopes,
  query = "",
  sort = { key: "name", direction: "asc" },
  page,
  onPage,
  onSort,
}: {
  integrations: IntegrationDto[];
  scopeIds?: ReadonlySet<string> | undefined;
  agentIds?: ReadonlySet<string> | undefined;
  services?: readonly string[] | undefined;
  problems?: readonly ConnectionAttention[] | undefined;
  scopes: ScopeDto[];
  query?: string | undefined;
  sort?: ListSort<SortKey> | undefined;
  page?: number | undefined;
  onPage: (page: number) => void;
  onSort: (key: SortKey) => void;
}) {
  const { t } = useLingui();
  const { label } = useAgentLabels();
  const labels = useConnectionLabels();
  const ref = useRef<HTMLTableElement>(null);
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
      (services.length === 0 || services.includes(connectionService(item))) &&
      (problems.length === 0 ||
        connectionAttention(item).some((key) => problems.includes(key))) &&
      [
        item.name,
        labels.serviceDetail(item),
        labels.account(item).label,
        ...item.grants.map(({ recipient }) =>
          recipient.kind === "agent" ? label(recipient.id) : recipient.name,
        ),
      ].some((value) => value?.toLocaleLowerCase().includes(needle)),
  );
  const problemOrder = (item: IntegrationDto) => {
    const [first] = connectionAttention(item);
    return first === undefined
      ? CONNECTION_ATTENTION.length
      : CONNECTION_ATTENTION.indexOf(first);
  };
  const ordered = useStableOrder({
    rows: matches,
    getId,
    orderKey: JSON.stringify([
      sort.key,
      sort.direction,
      scopeIds === undefined ? null : [...scopeIds],
      agentIds === undefined ? null : [...agentIds],
      services,
      problems,
      needle,
    ]),
    sort: (rows) =>
      rows.toSorted(
        (a, b) =>
          ((sort.key === "problem" ? problemOrder(a) - problemOrder(b) : 0) ||
            a.name.localeCompare(b.name) ||
            a.id.localeCompare(b.id)) * (sort.direction === "asc" ? 1 : -1),
      ),
  });
  const accountLine = (item: IntegrationDto) => {
    const { label: account, known } = labels.account(item);
    return known ? account : t`Account: ${account}`;
  };
  const current = clampPage(page, matches.length, pageSize);
  if (!matches.length)
    return (
      <EmptyState
        title={
          integrations.length ? (
            <Trans>No matching connections.</Trans>
          ) : (
            <Trans>No connections yet.</Trans>
          )
        }
      />
    );
  return (
    <div>
      <DataTable
        caption={t`Connections`}
        focusRef={ref}
        rows={ordered.rows.slice((current - 1) * pageSize, current * pageSize)}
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
              <div className="min-w-0 py-1.5">
                <PrimaryCell
                  name={item.name}
                  secondary={labels.serviceDetail(item)}
                  link={{
                    to: "/settings/integrations/$integrationId",
                    params: { integrationId: item.id },
                  }}
                />
                <p className="truncate text-xs text-muted-foreground @min-[44rem]:hidden">
                  {accountLine(item)}
                </p>
              </div>
            ),
          },
          {
            id: "account",
            header: t`Account`,
            visibleFrom: "lg",
            cell: (item) => {
              const account = labels.account(item);
              return (
                <span
                  className={cn(
                    "block truncate",
                    !account.known && "text-muted-foreground",
                  )}
                  title={account.label}
                >
                  {account.label}
                </span>
              );
            },
          },
          {
            id: "access",
            header: t`Access`,
            cell: (item) => (
              <AccessSummary
                agentLabel={label}
                grants={item.grants}
                scopes={scopes}
              />
            ),
          },
          {
            id: "problem",
            header: t`Problem`,
            sortKey: "problem",
            keepOnMobile: true,
            className: "w-52 @max-[32rem]:w-48",
            cell: (item) => <Problems problems={connectionAttention(item)} />,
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
  );
}

function Problems({ problems }: { problems: ConnectionAttention[] }) {
  const { attention } = useConnectionLabels();
  const [first, ...rest] = problems;
  if (first === undefined) return null;
  return (
    <span
      className="flex min-w-0 items-center gap-1.5"
      title={problems.map((key) => attention[key]).join(", ")}
    >
      <span className="min-w-0 truncate">
        <StateIndicator
          state={
            first === "event-failed" || first === "event-rejected"
              ? "failed"
              : "attention"
          }
        >
          {attention[first]}
        </StateIndicator>
      </span>
      {rest.length === 0 ? null : (
        <span className="shrink-0 text-xs text-muted-foreground">
          +{rest.length}
        </span>
      )}
    </span>
  );
}
