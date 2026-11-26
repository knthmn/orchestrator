import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { ReactNode } from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AgentSortKey } from "@/definitions/agent.defn";
import { useTierLabels } from "@/hooks/useTierLabels";

import { type AgentRow, type AgentSort, plainPreview, GIB } from "./agentRows";

export function AgentTable({
  rows,
  sort,
  onSort,
  now,
}: {
  rows: readonly AgentRow[];
  sort: AgentSort | undefined;
  onSort: (key: AgentSortKey) => void;
  now: number;
}) {
  const { t } = useLingui();
  const columns: { key: AgentSortKey; label: string; className?: string }[] = [
    { key: "agent", label: t`Agent` },
    { key: "scope", label: t`Scope` },
    { key: "tier", label: t`Tier` },
    { key: "state", label: t`State` },
    { key: "lastRun", label: t`Last run` },
    { key: "memory", label: t`Memory`, className: "w-40" },
    { key: "cpu", label: t`CPU`, className: "w-28" },
  ];
  return (
    <div className="relative overflow-x-auto rounded-md border">
      <table className="w-full text-sm">
        <caption className="sr-only">
          <Trans>Agents</Trans>
        </caption>
        <thead className="border-b bg-muted/40">
          <tr>
            {columns.map((column) => (
              <SortHeader
                key={column.key}
                label={column.label}
                sorted={sort?.key === column.key ? sort.direction : undefined}
                className={column.className}
                onSort={() => {
                  onSort(column.key);
                }}
              />
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <AgentTableRow key={row.agent.id} row={row} now={now} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SortHeader({
  label,
  sorted,
  className,
  onSort,
}: {
  label: string;
  sorted: "asc" | "desc" | undefined;
  className?: string | undefined;
  onSort: () => void;
}) {
  const Icon =
    sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <th
      scope="col"
      aria-sort={
        sorted === "asc"
          ? "ascending"
          : sorted === "desc"
            ? "descending"
            : undefined
      }
      className={cn("px-1 py-1 text-start font-medium", className)}
    >
      <button
        type="button"
        className="inline-flex min-h-8 items-center gap-1 rounded-sm px-2 text-xs whitespace-nowrap text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        onClick={onSort}
      >
        {label}
        <Icon
          aria-hidden
          className={cn("size-3", sorted === undefined && "opacity-40")}
        />
      </button>
    </th>
  );
}

function AgentTableRow({ row, now }: { row: AgentRow; now: number }) {
  const navigate = useNavigate();
  const { tierName } = useTierLabels();
  const { agent, questions, unread } = row;
  const archived = row.work === "archived";
  const preview =
    questions !== undefined
      ? plainPreview(questions.newest.question)
      : unread !== undefined
        ? plainPreview(unread.text)
        : undefined;
  const subtitle = [`@${agent.slug}`, agent.role]
    .filter((part) => part !== "")
    .join(" · ");
  return (
    <tr
      className={cn(
        "cursor-pointer hover:bg-muted",
        archived && "text-muted-foreground",
      )}
      onClick={(event) => {
        if (window.getSelection()?.toString()) return;
        if ((event.target as HTMLElement).closest("a, button")) return;
        void navigate({
          to: "/agents/$agentId",
          params: { agentId: agent.id },
        });
      }}
    >
      <td className="px-3 py-2.5 align-top">
        <div className="flex max-w-72 flex-wrap items-center gap-x-2 gap-y-1">
          <Link
            to="/agents/$agentId"
            params={{ agentId: agent.id }}
            className="font-medium break-words hover:underline focus-visible:underline focus-visible:outline-none"
          >
            {agent.name}
          </Link>
          {questions === undefined ? null : (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
              <Plural
                value={questions.count}
                one="# open question"
                other="# open questions"
              />
            </span>
          )}
          {unread === undefined ? null : (
            <span className="rounded-full bg-sky-100 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-sky-900 dark:bg-sky-900/40 dark:text-sky-100">
              <Trans>New message</Trans>
            </span>
          )}
        </div>
        <Truncated className="text-xs text-muted-foreground" text={subtitle} />
        {preview === undefined ? null : (
          <Truncated className="mt-0.5 text-xs" text={preview} />
        )}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        {row.scopeName}
        {agent.managesScope ? (
          <span className="ms-1 text-xs text-muted-foreground">
            <Trans>(manager)</Trans>
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">{tierName(agent.tier)}</td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        <StateCell row={row} />
      </td>
      <td className="px-3 py-2.5 whitespace-nowrap">
        <LastRunCell row={row} now={now} />
      </td>
      <td className="px-3 py-2.5">
        <MemoryCell row={row} />
      </td>
      <td className="px-3 py-2.5">
        <CpuCell row={row} />
      </td>
    </tr>
  );
}

function Truncated({ text, className }: { text: string; className: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<div className={cn("max-w-72 truncate", className)} />}
        delay={400}
      >
        {text}
      </TooltipTrigger>
      <TooltipContent className="max-w-sm break-words">{text}</TooltipContent>
    </Tooltip>
  );
}

const WORK_DOT = {
  working: "bg-emerald-500",
  failed: "bg-red-500",
  idle: "bg-muted-foreground/40",
  archived: "bg-transparent",
} as const;

function StateCell({ row }: { row: AgentRow }) {
  const work = {
    working: <Trans>Working</Trans>,
    failed: <Trans>Last turn failed</Trans>,
    idle: <Trans>Idle</Trans>,
    archived: <Trans>Archived</Trans>,
  }[row.work];
  const machine = {
    on: <Trans>Machine on</Trans>,
    starting: <Trans>Machine starting</Trans>,
    off: <Trans>Machine off</Trans>,
  }[row.machine.state];
  return (
    <span className="inline-flex flex-col">
      <span className="inline-flex items-center gap-1.5">
        <span
          aria-hidden
          className={cn("size-2 rounded-full", WORK_DOT[row.work])}
        />
        {work}
      </span>
      <span className="ps-3.5 text-xs text-muted-foreground">{machine}</span>
    </span>
  );
}

function LastRunCell({ row, now }: { row: AgentRow; now: number }) {
  const { i18n } = useLingui();
  const started = row.activity?.lastRunStartedAt;
  const ended = row.activity?.lastRunEndedAt;
  const exact = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const duration = (from: Date, to: number) =>
    formatDuration(i18n.locale, Math.max(0, to - from.getTime()));
  if (row.work === "working") {
    const running = started === undefined ? undefined : duration(started, now);
    return (
      <WithDetail
        detail={
          running === undefined ? undefined : (
            <Trans>Running for {running}</Trans>
          )
        }
      >
        <Trans>Now</Trans>
      </WithDetail>
    );
  }
  if (ended === undefined) {
    return (
      <span className="text-muted-foreground">
        <Trans>Never</Trans>
      </span>
    );
  }
  const at = exact.format(ended);
  const took =
    started === undefined ? undefined : duration(started, ended.getTime());
  return (
    <WithDetail
      detail={
        took === undefined ? (
          <Trans>Ended {at}</Trans>
        ) : (
          <Trans>
            Ended {at}, after {took}
          </Trans>
        )
      }
    >
      <time dateTime={ended.toISOString()}>
        {formatRelative(i18n.locale, ended.getTime() - now)}
      </time>
    </WithDetail>
  );
}

function WithDetail({
  detail,
  children,
}: {
  detail: ReactNode;
  children: ReactNode;
}) {
  if (detail === undefined) return <span>{children}</span>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span />} delay={300}>
        {children}
        <span className="sr-only">
          <Trans>({detail})</Trans>
        </span>
      </TooltipTrigger>
      <TooltipContent>{detail}</TooltipContent>
    </Tooltip>
  );
}

function MemoryCell({ row }: { row: AgentRow }) {
  const { i18n } = useLingui();
  const { memoryUsedBytes: used, memoryTotalBytes: total } = row.machine;
  if (used === undefined || total === undefined || total === 0) {
    return <NoValue />;
  }
  const number = new Intl.NumberFormat(i18n.locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const usedGib = number.format(used / GIB);
  const totalGib = number.format(total / GIB);
  return (
    <Meter share={used / total}>
      <Trans>
        {usedGib} / {totalGib} GiB
      </Trans>
    </Meter>
  );
}

function CpuCell({ row }: { row: AgentRow }) {
  const { i18n } = useLingui();
  const percent = row.machine.cpuPercent;
  if (percent === undefined) return <NoValue />;
  const label = new Intl.NumberFormat(i18n.locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(percent / 100);
  return <Meter share={percent / 100}>{label}</Meter>;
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

function Meter({ share, children }: { share: number; children: ReactNode }) {
  const clamped = Math.min(1, Math.max(0, share));
  return (
    <span className="flex flex-col gap-1">
      <span className="text-xs whitespace-nowrap tabular-nums">{children}</span>
      <span
        aria-hidden
        className="block h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <span
          className={cn(
            "block h-full rounded-full",
            clamped > 0.9
              ? "bg-red-500"
              : clamped > 0.7
                ? "bg-amber-500"
                : "bg-emerald-500",
          )}
          style={{ width: `${String(Math.round(clamped * 100))}%` }}
        />
      </span>
    </span>
  );
}

function formatRelative(locale: string, deltaMs: number): string {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const seconds = Math.round(deltaMs / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return format.format(0, "minute");
  if (abs < 3600) return format.format(Math.round(seconds / 60), "minute");
  if (abs < 86_400) return format.format(Math.round(seconds / 3600), "hour");
  if (abs < 30 * 86_400) {
    return format.format(Math.round(seconds / 86_400), "day");
  }
  return format.format(Math.round(seconds / (30 * 86_400)), "month");
}

function formatDuration(locale: string, ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const unit = (value: number, kind: "second" | "minute" | "hour") =>
    new Intl.NumberFormat(locale, {
      style: "unit",
      unit: kind,
      unitDisplay: "long",
    }).format(value);
  if (ms < 60_000) return unit(Math.max(1, Math.round(ms / 1000)), "second");
  if (minutes < 60) return unit(minutes, "minute");
  return unit(Math.round((minutes / 60) * 10) / 10, "hour");
}
