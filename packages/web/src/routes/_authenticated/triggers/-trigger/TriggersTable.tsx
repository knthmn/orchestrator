import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon, PauseIcon, PlayIcon, Trash2Icon } from "lucide-react";
import type { RefObject } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import {
  type DataColumn,
  DataTable,
  PrimaryCell,
} from "@/components/page/DataTable";
import type { ListSort } from "@/components/page/listSearch";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { useRecurrenceLabel } from "@/hooks/useRecurrenceLabel";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { waitsForResume } from "@/lib/triggerSchedule";

import type { TriggerSortKey } from "./triggerOrder";

export function TriggersTable({
  triggers,
  sort,
  onSort,
  onToggle,
  onDelete,
  tableRef,
}: {
  triggers: readonly TriggerDto[];
  sort: ListSort<TriggerSortKey>;
  onSort: (key: TriggerSortKey) => void;
  onToggle: (trigger: TriggerDto, action: "pause" | "resume") => void;
  onDelete: (trigger: TriggerDto) => void;
  tableRef: RefObject<HTMLTableElement | null>;
}) {
  const { t } = useLingui();
  const recurrence = useRecurrenceLabel();
  const columns: DataColumn<TriggerDto, TriggerSortKey>[] = [
    {
      id: "name",
      header: t`Name`,
      sortKey: "name",
      keepOnMobile: true,
      cell: (trigger) => (
        <div className="min-w-0 space-y-1 py-1">
          <PrimaryCell
            name={trigger.name}
            link={{
              to: "/triggers/$triggerId",
              params: { triggerId: trigger.id },
            }}
            secondary={
              trigger.schedule === null ? undefined : (
                <span className="whitespace-normal">
                  {recurrence(trigger.schedule)}
                </span>
              )
            }
          />
          <div className="@min-[32rem]:hidden">
            <Wakes trigger={trigger} />
          </div>
        </div>
      ),
    },
    {
      id: "wakes",
      className: "w-52",
      header: t`Wakes`,
      cell: (trigger) => <Wakes trigger={trigger} />,
    },
    {
      id: "next",
      className: "w-32",
      header: t`Next run`,
      sortKey: "next",
      keepOnMobile: true,
      cell: (trigger) => (
        <>
          <NextRun trigger={trigger} />
          <div className="mt-1 text-xs whitespace-normal text-muted-foreground @min-[44rem]:hidden">
            <p>
              {trigger.lastRunAt === null ? (
                <Trans>Last run: never</Trans>
              ) : (
                <Trans>
                  Last run: <RelativeTime date={trigger.lastRunAt} />
                </Trans>
              )}
            </p>
            <LastResult trigger={trigger} />
          </div>
        </>
      ),
    },
    {
      id: "last",
      visibleFrom: "lg",
      className: "w-28",
      header: t`Last run`,
      sortKey: "last",
      cell: (trigger) =>
        trigger.lastRunAt === null ? (
          <span className="text-muted-foreground">
            <Trans>Never</Trans>
          </span>
        ) : (
          <RelativeTime date={trigger.lastRunAt} />
        ),
    },
    {
      id: "result",
      visibleFrom: "lg",
      className: "w-36",
      header: t`Result`,
      sortKey: "result",
      cell: (trigger) => <LastResult trigger={trigger} />,
    },
    {
      id: "actions",
      className: "w-12",
      keepOnMobile: true,
      header: (
        <span className="sr-only">
          <Trans>Actions</Trans>
        </span>
      ),
      cell: (trigger) => (
        <RowActions trigger={trigger} onToggle={onToggle} onDelete={onDelete} />
      ),
    },
  ];
  return (
    <DataTable
      caption={t`Triggers`}
      columns={columns}
      rows={triggers}
      getRowId={(trigger) => trigger.id}
      sort={sort}
      onSort={onSort}
      focusRef={tableRef}
    />
  );
}

function Wakes({ trigger }: { trigger: TriggerDto }) {
  const { t } = useLingui();
  const [first] = trigger.targets;
  if (first === undefined) return null;
  const rest = trigger.targets.length - 1;
  return (
    <div className="flex min-w-0 items-start gap-1.5">
      <Link
        to="/agents/$agentId"
        params={{ agentId: first.agentId }}
        className="min-w-0 rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AgentNameById agentId={first.agentId} stacked />
      </Link>
      {rest === 0 ? null : (
        <span className="shrink-0 leading-tight text-muted-foreground tabular-nums">
          <span aria-hidden>+{rest}</span>
          <span className="sr-only">
            {t`${plural(rest, {
              one: "and # more agent",
              other: "and # more agents",
            })}`}
          </span>
        </span>
      )}
    </div>
  );
}

function NextRun({ trigger }: { trigger: TriggerDto }) {
  if (!trigger.paused && !trigger.done && trigger.nextRunAt !== null)
    return <RelativeTime date={trigger.nextRunAt} />;
  return (
    <span className="text-muted-foreground">
      {trigger.paused ? (
        <Trans>Paused</Trans>
      ) : trigger.done ? (
        <Trans>Done</Trans>
      ) : (
        <Trans>Not scheduled</Trans>
      )}
    </span>
  );
}

function LastResult({ trigger }: { trigger: TriggerDto }) {
  const label = useRunStatusLabel();
  const result = trigger.lastRunStatus;
  if (result === null)
    return (
      <span className="sr-only">
        <Trans>Not run yet</Trans>
      </span>
    );
  if (result === "failed")
    return (
      <StateIndicator state="failed">
        <Trans>Failed</Trans>
      </StateIndicator>
    );
  return result === "skipped" ? <Trans>Skipped</Trans> : label(result);
}

function RowActions({
  trigger,
  onToggle,
  onDelete,
}: {
  trigger: TriggerDto;
  onToggle: (trigger: TriggerDto, action: "pause" | "resume") => void;
  onDelete: (trigger: TriggerDto) => void;
}) {
  const { t } = useLingui();
  const name = trigger.name;
  const resumes = trigger.paused || waitsForResume(trigger);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="pointer-coarse:size-11"
            aria-label={t`Actions for ${name}`}
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {trigger.done && !trigger.paused ? null : (
          <DropdownMenuItem
            onClick={() => {
              onToggle(trigger, resumes ? "resume" : "pause");
            }}
          >
            {resumes ? <PlayIcon aria-hidden /> : <PauseIcon aria-hidden />}
            {resumes ? <Trans>Resume</Trans> : <Trans>Pause</Trans>}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          variant="destructive"
          onClick={() => {
            onDelete(trigger);
          }}
        >
          <Trash2Icon aria-hidden />
          <Trans>Delete</Trans>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
