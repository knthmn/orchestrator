import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { AlertTriangleIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { agentNameMessage } from "@/components/agent/AgentName";
import {
  DataTable,
  PrimaryCell,
  type DataColumn,
} from "@/components/page/DataTable";
import { StateIndicator } from "@/components/page/StateIndicator";
import { RelativeTime } from "@/components/ui/relative-time";
import type { AgentSortKey } from "@/definitions/agent.defn";
import type { MonitoringDto } from "@/definitions/monitoring.defn";

import { type AgentRow, type AgentSort, plainPreview, GIB } from "./agentRows";
import { MachineSpark, useMachineSparks } from "./MachineSpark";
import { MachineState } from "./MachineState";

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
  const onIds = rows.flatMap((row) =>
    row.machine.state === "on" ? [row.agent.id] : [],
  );
  const cpu = useMachineSparks("machine_cpu_percent", onIds);
  const memory = useMachineSparks("machine_memory_bytes", onIds);
  const columns: DataColumn<AgentRow, AgentSortKey>[] = [
    {
      id: "agent",
      header: t`Agent`,
      sortKey: "agent",
      keepOnMobile: true,
      cell: (row) => <AgentCell row={row} />,
    },
    {
      id: "state",
      className: "w-36",
      header: t`State`,
      sortKey: "state",
      keepOnMobile: true,
      cell: (row) => <StateCell row={row} />,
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
      id: "pool",
      visibleFrom: "xl",
      className: "w-24",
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
      id: "cpu",
      visibleFrom: "lg",
      className: "w-32",
      header: t`CPU`,
      sortKey: "cpu",
      cell: (row) => (
        <CpuCell
          row={row}
          data={cpu.byAgent.get(row.agent.id)}
          failed={cpu.failed}
        />
      ),
    },
    {
      id: "memory",
      visibleFrom: "xl",
      className: "w-32",
      header: t`Memory`,
      sortKey: "memory",
      cell: (row) => (
        <MemoryCell
          row={row}
          data={memory.byAgent.get(row.agent.id)}
          failed={memory.failed}
        />
      ),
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

function AgentCell({ row }: { row: AgentRow }) {
  const { i18n } = useLingui();
  const { agent, attention, scopeName } = row;
  const name = agent.name;
  const reason =
    attention === undefined ? undefined : plainPreview(attention.reason);
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      aria-label={i18n._(agentNameMessage(name, scopeName))}
      aria-description={reason ?? (agent.role === "" ? undefined : agent.role)}
      className="block rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      <PrimaryCell
        name={agent.name}
        secondary={
          <span className="flex min-w-0 items-center gap-1">
            <span className="max-w-[50%] shrink-0 truncate" title={scopeName}>
              {scopeName}
            </span>
            {reason === undefined ? (
              agent.role === "" ? null : (
                <span className="min-w-0 truncate" title={agent.role}>
                  <span aria-hidden>· </span>
                  {agent.role}
                </span>
              )
            ) : (
              <span className="flex min-w-0 items-center gap-1" title={reason}>
                <span aria-hidden>·</span>
                <AlertTriangleIcon
                  aria-hidden
                  className="size-3 shrink-0 text-attention"
                />
                <span className="truncate">{reason}</span>
              </span>
            )}
          </span>
        }
        leading={
          <AgentAvatar kind={agent.kind} color={row.scopeColor} size={32} />
        }
      />
    </Link>
  );
}

function StateCell({ row }: { row: AgentRow }) {
  const { t } = useLingui();
  const busy = row.work === "working" || row.work === "failed";
  if (row.attention !== undefined && !busy)
    return (
      <span className="inline-flex items-center gap-1 text-sm whitespace-nowrap text-attention">
        <AlertTriangleIcon aria-hidden className="size-3.5" />
        <Trans>Attention</Trans>
      </span>
    );
  if (busy)
    return (
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <StateIndicator state={row.work === "working" ? "working" : "failed"}>
          {row.work === "working" ? (
            <Trans>Working</Trans>
          ) : (
            <Trans>Failed</Trans>
          )}
        </StateIndicator>
        {row.attention === undefined ? null : (
          <AlertTriangleIcon
            role="img"
            aria-label={t`Needs attention`}
            className="size-4 shrink-0 text-attention"
          />
        )}
      </span>
    );
  return (
    <span className="text-sm text-muted-foreground">
      {row.work === "archived" ? <Trans>Archived</Trans> : <Trans>Idle</Trans>}
    </span>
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

const SPARK = "h-5 w-12 shrink-0";

function SparkValue({
  data,
  max,
  failed,
  children,
}: {
  data: MonitoringDto | undefined;
  max: number | undefined;
  failed: boolean;
  children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-1.5 text-xs whitespace-nowrap tabular-nums">
      <MachineSpark data={data} max={max} failed={failed} className={SPARK} />
      {children}
    </span>
  );
}

function MemoryCell({
  row,
  data,
  failed,
}: {
  row: AgentRow;
  data: MonitoringDto | undefined;
  failed: boolean;
}) {
  const { i18n } = useLingui();
  const { memoryUsedBytes: used, memoryTotalBytes: total } = row.machine;
  if (row.machine.state !== "on") return null;
  const gib =
    used === undefined
      ? ""
      : new Intl.NumberFormat(i18n.locale, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        }).format(used / GIB);
  return (
    <SparkValue data={data} max={total} failed={failed}>
      {used === undefined ? <NoValue /> : <Trans>{gib} GiB</Trans>}
    </SparkValue>
  );
}

function CpuCell({
  row,
  data,
  failed,
}: {
  row: AgentRow;
  data: MonitoringDto | undefined;
  failed: boolean;
}) {
  const { i18n } = useLingui();
  const { state, cpuPercent } = row.machine;
  if (state !== "on")
    return (
      <span className="text-xs text-muted-foreground">
        <MachineState state={state} />
      </span>
    );
  return (
    <SparkValue data={data} max={1} failed={failed}>
      {cpuPercent === undefined ? (
        <NoValue />
      ) : (
        new Intl.NumberFormat(i18n.locale, {
          style: "percent",
          maximumFractionDigits: 0,
        }).format(cpuPercent / 100)
      )}
    </SparkValue>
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
