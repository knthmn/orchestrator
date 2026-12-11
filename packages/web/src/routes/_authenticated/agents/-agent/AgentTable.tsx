import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import type { RefObject } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import {
  DataTable,
  PrimaryCell,
  type DataColumn,
} from "@/components/page/DataTable";
import { StateIndicator } from "@/components/page/StateIndicator";
import { ScopeDot } from "@/components/scope/ScopeDot";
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
      className: "w-full max-w-0 md:w-auto md:max-w-sm",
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
                  icon={row.agent.icon}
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
      header: t`Scope`,
      sortKey: "scope",
      cell: (row) => (
        <div className="space-y-1">
          <Link
            to="/scopes/$scope"
            params={{ scope: row.scopeSlug }}
            className="inline-flex items-center gap-1.5 whitespace-nowrap hover:underline"
          >
            <ScopeDot color={row.scopeColor} />
            {row.scopeName}
          </Link>
          {row.agent.managesScope ? (
            <p className="text-xs text-muted-foreground">
              <Trans>Manager</Trans>
            </p>
          ) : null}
          {row.isDefault === true ? (
            <p className="text-xs text-muted-foreground">
              <Trans>Default agent</Trans>
            </p>
          ) : null}
        </div>
      ),
    },
    {
      id: "state",
      header: t`State`,
      sortKey: "state",
      keepOnMobile: true,
      cell: (row) => <StateCell row={row} />,
    },
    {
      id: "pool",
      header: t`Pool`,
      sortKey: "pool",
      cell: (row) => (
        <Link
          to="/settings/models"
          className="whitespace-nowrap hover:underline"
        >
          {row.poolName || t`Unavailable`}
        </Link>
      ),
    },
    {
      id: "lastRun",
      header: t`Last run`,
      sortKey: "lastRun",
      cell: (row) => <LastRunCell row={row} />,
    },
    {
      id: "memory",
      header: t`Memory`,
      sortKey: "memory",
      align: "end",
      cell: (row) => <MemoryCell row={row} />,
    },
    {
      id: "cpu",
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
  const work = {
    working: <Trans>Working</Trans>,
    failed: <Trans>Failed</Trans>,
    idle: <Trans>Idle</Trans>,
    archived: <Trans>Archived</Trans>,
  }[row.work];
  const machine = {
    on: <Trans>Machine on</Trans>,
    starting: <Trans>Machine starting</Trans>,
    off: <Trans>Machine off</Trans>,
  }[row.machine.state];
  return (
    <div className="flex flex-col items-start gap-1">
      {row.attention === undefined ? null : (
        <StateIndicator state="attention">
          <Trans>Needs attention</Trans>
        </StateIndicator>
      )}
      <StateIndicator
        state={
          row.work === "working" || row.work === "failed" ? row.work : "quiet"
        }
      >
        {work}
      </StateIndicator>
      <p className="text-xs whitespace-nowrap text-muted-foreground">
        {machine}
      </p>
    </div>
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
