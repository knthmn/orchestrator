import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { ArrowLeftIcon, SquareIcon } from "lucide-react";
import { useRef } from "react";

import { ChatScroller } from "@/components/agent-chat/ChatScroller";
import { chatMessages, windowOffset } from "@/components/agent-chat/chatState";
import { ChatStatus } from "@/components/agent-chat/ChatStatus";
import { SubagentUsageLine } from "@/components/agent-chat/SubagentUsage";
import { useLeveledRows } from "@/components/agent-chat/useLeveledRows";
import { useViewLevel } from "@/components/agent-chat/useViewLevel";
import {
  ResetViewButton,
  ViewLevelSwitch,
} from "@/components/agent-chat/ViewLevelControls";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { pageWidth } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button, buttonVariants } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  SubagentDto,
  SubagentUsageDto,
} from "@/definitions/subagent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { useSubagentChat } from "@/hooks/useSubagentChat";
import { orpc } from "@/lib/orpc";

const REFRESH_WHILE_WORKING_MS = 5000;

export function useSubagents(agentId: string) {
  return useQuery({
    ...orpc.desks.subagents.queryOptions({ input: { agentId } }),
    refetchInterval: (current) =>
      current.state.data?.subagents.some(
        (subagent) => subagent.status === "working",
      ) === true
        ? REFRESH_WHILE_WORKING_MS
        : false,
  });
}

type SubagentRow = {
  subagent: SubagentDto;
  depth: number;
  parent: string | undefined;
};

/** Subagents in tree order: each one follows the subagent that started it. */
function subagentRows(subagents: SubagentDto[]): SubagentRow[] {
  const byId = new Map(subagents.map((item) => [item.conversationId, item]));
  const children = new Map<number, SubagentDto[]>();
  const roots: SubagentDto[] = [];
  for (const subagent of subagents) {
    if (byId.has(subagent.parentConversationId)) {
      const siblings = children.get(subagent.parentConversationId) ?? [];
      siblings.push(subagent);
      children.set(subagent.parentConversationId, siblings);
    } else {
      roots.push(subagent);
    }
  }
  const rows: SubagentRow[] = [];
  const visit = (
    subagent: SubagentDto,
    depth: number,
    parent: string | undefined,
  ) => {
    rows.push({ subagent, depth, parent });
    for (const child of children.get(subagent.conversationId) ?? []) {
      visit(child, depth + 1, subagent.name);
    }
  };
  for (const root of roots) visit(root, 0, undefined);
  return rows;
}

function SubagentStatusBadge({ subagent }: { subagent: SubagentDto }) {
  return (
    <StateIndicator
      state={
        subagent.status === "working"
          ? "working"
          : subagent.status === "failed"
            ? "failed"
            : "quiet"
      }
    >
      {subagent.status === "working" ? (
        <Trans>Working</Trans>
      ) : subagent.status === "failed" ? (
        <Trans>Failed</Trans>
      ) : (
        <Trans>Idle</Trans>
      )}
    </StateIndicator>
  );
}

export function SubagentList({
  agentName,
  subagents,
  selected,
  usage,
  agentPoolId,
  onNavigate,
}: {
  agentName: string;
  subagents: SubagentDto[];
  usage?: SubagentUsageDto | undefined;
  agentPoolId?: string | undefined;
  selected: number | undefined;
  onNavigate?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const { poolName } = usePoolNames();
  const usageById = new Map(
    usage?.subagents.map((row) => [row.conversationId, row]),
  );
  return (
    <ul className="flex flex-col gap-1" aria-label={t`Subagents`}>
      {subagentRows(subagents).map(({ subagent, depth, parent }) => {
        const pool =
          subagent.poolId === null || subagent.poolId === agentPoolId
            ? undefined
            : poolName(subagent.poolId);
        const starter = parent ?? agentName;
        const startedBy =
          depth === 0
            ? t`Started by ${starter}`
            : t`Started by subagent ${starter}`;
        const current = subagent.conversationId === selected;
        return (
          <li
            key={subagent.conversationId}
            className={cn("min-w-0 rounded-md", current && "bg-muted")}
            style={{
              paddingInlineStart: `${String(Math.min(depth, 3) * 0.5)}rem`,
            }}
          >
            <Link
              to="."
              search={(previous) => ({
                ...previous,
                subagent: subagent.conversationId,
              })}
              aria-current={current ? "page" : undefined}
              aria-description={startedBy}
              title={startedBy}
              onClick={onNavigate}
              className={cn(
                "flex w-full min-w-0 flex-col gap-1 rounded-md px-3 pt-2.5 pb-1 text-start transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                current && "bg-muted",
              )}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span
                  className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium"
                  title={subagent.name}
                >
                  {subagent.name}
                </span>
                <span className="inline-flex w-20 shrink-0 justify-end">
                  <SubagentStatusBadge subagent={subagent} />
                </span>
              </span>
              <span
                className="truncate text-xs text-muted-foreground"
                title={subagent.task}
              >
                {subagent.task}
              </span>
              {depth === 0 ? null : (
                <span
                  className="truncate text-xs text-muted-foreground"
                  title={starter}
                >
                  {startedBy}
                </span>
              )}
            </Link>
            <div className="flex items-center justify-between gap-2 px-3 pb-2 text-xs text-muted-foreground">
              {usage === undefined ? (
                <span />
              ) : (
                <SubagentUsageLine
                  usage={usageById.get(subagent.conversationId)}
                />
              )}
              <span className="inline-flex min-w-0 items-center gap-2">
                {pool === undefined ? null : (
                  <span className="min-w-0 truncate">{t`Pool: ${pool}`}</span>
                )}
                <RelativeTime date={new Date(subagent.spawnedAt)} />
              </span>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function SubagentTranscript({
  agentId,
  agentName,
  subagent,
  starter,
}: {
  agentId: string;
  agentName: string;
  subagent: SubagentDto;
  starter: string | undefined;
}) {
  const { t } = useLingui();
  const { poolName } = usePoolNames();
  const queryClient = useQueryClient();
  const { state, connected, missing, loadEarlier } = useSubagentChat(
    agentId,
    subagent.conversationId,
  );
  const messages = chatMessages(state);
  const view = useViewLevel(`subagents:${agentId}`, "all");
  const {
    rows: leveledRows,
    anchor,
    setContainer,
    beforeLevelChange,
  } = useLeveledRows({
    messages,
    level: view.level,
    running: state.running,
    agentLabel: subagent.name,
    transcript: true,
    keyOffset: windowOffset(state, messages),
  });
  const name = subagent.name;
  const pool = subagent.poolId === null ? undefined : poolName(subagent.poolId);
  const heading = useRef<HTMLHeadingElement>(null);
  const stop = useMutation(
    orpc.desks.stopSubagent.mutationOptions({
      onSuccess: () =>
        queryClient.invalidateQueries({
          queryKey: orpc.desks.subagents.queryKey({ input: { agentId } }),
        }),
    }),
  );
  const startedBy = starter ?? agentName;
  return (
    <section
      ref={setContainer}
      aria-label={t`Subagent ${name}`}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="border-b">
        <div
          className={cn(
            pageWidth,
            "flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 py-1.5",
          )}
        >
          <ReturnToMainAgent />
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <h2
              ref={heading}
              tabIndex={-1}
              className="font-mono font-medium [overflow-wrap:anywhere] outline-none"
            >
              {name}
            </h2>
            <SubagentStatusBadge subagent={subagent} />
            <span className="text-xs text-muted-foreground">
              {starter === undefined
                ? t`Started by ${startedBy}`
                : t`Started by subagent ${startedBy}`}
            </span>
            {pool === undefined ? null : (
              <span className="text-xs text-muted-foreground">{t`Pool: ${pool}`}</span>
            )}
          </div>
          <ViewLevelSwitch
            level={view.level}
            onChoose={(level) => {
              beforeLevelChange();
              view.choose(level);
            }}
          >
            {view.chosen ? (
              <ResetViewButton
                label={t`Reset view`}
                onReset={() => {
                  beforeLevelChange();
                  view.reset();
                }}
              />
            ) : null}
          </ViewLevelSwitch>
          {subagent.status === "working" ? (
            <Button
              variant="outline"
              size="sm"
              className="pointer-coarse:h-11"
              isPending={stop.isPending}
              onClick={() => {
                stop.mutate(
                  { agentId, conversationId: subagent.conversationId },
                  {
                    onSuccess: () => {
                      heading.current?.focus();
                    },
                  },
                );
              }}
            >
              {stop.isPending ? null : (
                <SquareIcon aria-hidden className="size-3 fill-current" />
              )}
              <Trans>Stop subagent</Trans>
            </Button>
          ) : null}
        </div>
      </div>
      {!state.loaded && !missing ? (
        <div className={cn(pageWidth, "min-h-0 flex-1 py-4")}>
          <SkeletonRows rows={4} label={t`Loading the transcript`} />
        </div>
      ) : (
        <ChatScroller
          key={subagent.conversationId}
          label={t`Transcript of ${name}`}
          rows={leveledRows}
          anchor={anchor}
          earlier={
            state.hasEarlier
              ? { key: String(state.entries[0]?.id), load: loadEarlier }
              : undefined
          }
          empty={
            <EmptyState
              title={
                missing
                  ? t`This subagent no longer exists.`
                  : t`No messages yet.`
              }
            />
          }
        />
      )}
      <div className={cn(pageWidth, "flex flex-col gap-1 pb-4")}>
        {missing ? (
          <div role="status" />
        ) : (
          <ChatStatus
            state={state}
            connected={connected}
            lastMessage={messages.at(-1)}
            transcript
          />
        )}
        {stop.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The subagent did not stop. Try again.</Trans>
          </p>
        ) : null}
      </div>
    </section>
  );
}

function ReturnToMainAgent() {
  const { t } = useLingui();
  const label = t`Return to main agent`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="."
            search={(previous) => ({ ...previous, subagent: undefined })}
            aria-label={label}
            className={cn(
              buttonVariants({ variant: "ghost", size: "icon-sm" }),
              "-ms-2 pointer-coarse:size-11",
            )}
          />
        }
      >
        <ArrowLeftIcon aria-hidden />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Shown for a subagent link while the list loads, or when the subagent is gone. */
export function SubagentUnavailable({
  reason,
  onRetry,
  isRetrying,
}: {
  reason: "loading" | "failed" | "missing";
  onRetry: () => void;
  isRetrying: boolean;
}) {
  const { t } = useLingui();
  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="border-b">
        <div className={cn(pageWidth, "flex items-center gap-3 py-2")}>
          <ReturnToMainAgent />
        </div>
      </div>
      <div className={cn(pageWidth, "py-6")}>
        {reason === "loading" ? (
          <SkeletonRows rows={4} label={t`Loading the transcript`} />
        ) : reason === "failed" ? (
          <ErrorState
            message={t`The subagents could not be loaded.`}
            onRetry={onRetry}
            isRetrying={isRetrying}
          />
        ) : (
          <EmptyState title={t`This subagent no longer exists.`} />
        )}
      </div>
    </section>
  );
}
