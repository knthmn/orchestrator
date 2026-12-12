import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import type { RefObject } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { AgentStatus } from "@/components/agent/AgentStatus";
import {
  DataTable,
  PrimaryCell,
  type DataColumn,
} from "@/components/page/DataTable";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentSortKey } from "@/definitions/agent.defn";

import { type AgentRow, type AgentSort, plainPreview, GIB } from "./agentRows";

export function AgentTable({
  rows,
  sort,
  onSort,
  focusRef,
}: {
  rows: readonly AgentRow[];
  sort: AgentSort;
  onSort: (key: AgentSortKey) => void;
  focusRef: RefObject<HTMLTableElement | null>;
}) {
  const { t } = useLingui();
  const columns: DataColumn<AgentRow, AgentSortKey>[] = [
    {
      id: "agent",
      header: t`Agent`,
      sortKey: "agent",
      keepOnMobile: true,
      cell: (row) => (
        <div className="space-y-1">
          <Link
            to="/agents/$agentId"
            params={{ agentId: row.agent.id }}
            aria-label={row.agent.name}
            aria-description={row.agent.role}
            className="block rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            <PrimaryCell
              name={row.agent.name}
              secondary={row.agent.role || undefined}
              leading={
                <AgentAvatar
                  kind={row.agent.kind}
                  color={row.scopeColor}
                  size={32}
                />
              }
            />
          </Link>
          {row.attention === undefined ? null : (
            <p
              className="max-w-xs truncate ps-11 text-xs text-muted-foreground"
              title={plainPreview(row.attention.reason)}
            >
              {plainPreview(row.attention.reason)}
            </p>
          )}
        </div>
      ),
    },
    {
      id: "scope",
      visibleFrom: "lg",
      className: "w-28",
      header: t`Scope`,
      sortKey: "scope",
      cell: (row) => (
        <div className="space-y-1">
          <ScopeLink
            compact
            scope={{
              slug: row.scopeSlug,
              name: row.scopeName,
              ...(row.scopeColor === undefined
                ? {}
                : { color: row.scopeColor }),
            }}
          />
          <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            {row.agent.managesScope ? (
              <span>
                <Trans>Manager</Trans>
              </span>
            ) : null}
            {row.isDefault === true ? (
              <span aria-label={t`Default agent`}>
                <Trans>Default</Trans>
              </span>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      id: "state",
      className: "w-40 @min-[60rem]:w-32",
      header: t`State`,
      sortKey: "state",
      keepOnMobile: true,
      cell: (row) => <StateCell row={row} />,
    },
    {
      id: "tags",
      header: t`Tags`,
      visibleFrom: "xl",
      className: "w-24",
      sortKey: "tags",
      cell: ({ agent }) => (
        <span className="block truncate text-xs" title={agent.tags.join(", ")}>
          {agent.tags.join(", ") || "–"}
        </span>
      ),
    },
    {
      id: "createdBy",
      header: t`Created by`,
      visibleFrom: "xl",
      className: "w-28",
      sortKey: "createdBy",
      cell: ({ agent, creatorName }) =>
        agent.createdByAgentId === null || creatorName === undefined ? (
          "–"
        ) : (
          <Link
            to="/agents/$agentId"
            params={{ agentId: agent.createdByAgentId }}
            title={creatorName}
            className="block truncate hover:underline"
          >
            {creatorName}
          </Link>
        ),
    },
    {
      id: "pool",
      visibleFrom: "xl",
      className: "w-20",
      header: t`Pool`,
      sortKey: "pool",
      cell: (row) => (
        <Link
          to="/settings/models"
          title={row.poolName}
          className="block truncate hover:underline"
        >
          {row.poolName || t`Unavailable`}
        </Link>
      ),
    },
    {
      id: "lastRun",
      visibleFrom: "lg",
      className: "w-24",
      header: t`Last run`,
      sortKey: "lastRun",
      cell: (row) => <LastRunCell row={row} />,
    },
    {
      id: "memory",
      visibleFrom: "xl",
      className: "w-24",
      header: t`Memory`,
      sortKey: "memory",
      align: "end",
      cell: (row) => <MemoryCell row={row} />,
    },
    {
      id: "cpu",
      visibleFrom: "xl",
      className: "w-16",
      header: t`CPU`,
      sortKey: "cpu",
      align: "end",
      cell: (row) => <CpuCell row={row} />,
    },
  ];
  return (
    <DataTable
      caption={t`Agents`}
      columns={columns}
      rows={rows}
      getRowId={(row) => row.agent.id}
      sort={sort}
      onSort={onSort}
      focusRef={focusRef}
    />
  );
}

function StateCell({ row }: { row: AgentRow }) {
  return (
    <AgentStatus
      work={row.work}
      machine={row.machine.state}
      needsAttention={row.attention !== undefined}
    />
  );
}

function LastRunCell({ row }: { row: AgentRow }) {
  const last =
    row.work === "working"
      ? row.activity?.lastRunStartedAt
      : (row.activity?.lastRunEndedAt ?? row.activity?.lastRunStartedAt);
  return last === undefined ? (
    <span className="text-muted-foreground">
      <Trans>Never</Trans>
    </span>
  ) : (
    <div className="whitespace-nowrap">
      <RelativeTime date={last} />
    </div>
  );
}

function MemoryCell({ row }: { row: AgentRow }) {
  const { i18n } = useLingui();
  const { memoryUsedBytes: used, memoryTotalBytes: total } = row.machine;
  if (
    row.machine.state !== "on" ||
    used === undefined ||
    total === undefined ||
    total === 0
  )
    return <NoValue />;
  const number = new Intl.NumberFormat(i18n.locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const usedGib = number.format(used / GIB);
  const totalGib = number.format(total / GIB);
  return (
    <span className="text-xs whitespace-nowrap">
      <Trans>
        {usedGib} / {totalGib} GiB
      </Trans>
    </span>
  );
}

function CpuCell({ row }: { row: AgentRow }) {
  const { i18n } = useLingui();
  const percent = row.machine.cpuPercent;
  if (row.machine.state !== "on" || percent === undefined) return <NoValue />;
  return (
    <span className="text-xs">
      {new Intl.NumberFormat(i18n.locale, {
        style: "percent",
        maximumFractionDigits: 0,
      }).format(percent / 100)}
    </span>
  );
}

function NoValue() {
  return (
    <span className="text-muted-foreground">
      <span aria-hidden>–</span>
      <span className="sr-only">
        <Trans>No reading</Trans>
      </span>
    </span>
  );
}
