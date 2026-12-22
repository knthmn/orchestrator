import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  PencilIcon,
  PinIcon,
  RotateCcwIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  AgentChat,
  type AgentChatHandle,
} from "@/components/agent-chat/AgentChat";
import { latestModel } from "@/components/agent-chat/chatState";
import {
  SubagentList,
  SubagentTranscript,
  SubagentUnavailable,
  useSubagents,
} from "@/components/agent-chat/Subagents";
import { useViewLevel } from "@/components/agent-chat/useViewLevel";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { useAgentKindLabels } from "@/components/agent/agentKindLabels";
import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { StateIndicator } from "@/components/page/StateIndicator";
import { ScopeLink } from "@/components/scope/ScopeLink";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { formatExactTime, RelativeTime } from "@/components/ui/relative-time";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { type AgentDto, ViewLevel } from "@/definitions/agent.defn";
import { useDeskChat } from "@/hooks/useDeskChat";
import { usePoolNames } from "@/hooks/usePoolNames";
import { useViewLevelLabels } from "@/hooks/useViewLevelLabels";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { AgentDetails } from "./AgentDetails";
import { AgentDialog } from "./AgentDialog";
import { AgentSchedule } from "./AgentSchedule";
import { ResetMachineDialog } from "./ResetMachineDialog";
import { type PanelTab, SidePanel } from "./SidePanel";
import { useAgentSchedule } from "./useAgentSchedule";

export function AgentPage({
  agent,
  subagent,
}: {
  agent: AgentDto;
  subagent?: number | undefined;
}) {
  const { t, i18n } = useLingui();
  const { poolName, query: pools } = usePoolNames();
  const activityQuery = useQuery({
    ...orpc.agents.list.queryOptions(),
    refetchInterval: 5000,
  });
  const kindLabels = useAgentKindLabels();
  const creator = activityQuery.data?.agents.find(
    (item) => item.id === agent.createdByAgentId,
  );
  const activity = activityQuery.data?.activity.find(
    (item) => item.agentId === agent.id,
  );
  const machine = activityQuery.data?.machines.find(
    (item) => item.agentId === agent.id,
  );
  const queryClient = useQueryClient();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scope = scopes.data?.scopes.find((item) => item.id === agent.scopeId);
  const { data: authState } = authClient.useSession();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const archived = agent.archivedAt !== null;
  const agentName = agent.name;
  const pool = poolName(agent.poolId);
  const lastRunEndedAt = activity?.lastRunEndedAt;
  const lastRunExact =
    lastRunEndedAt === undefined
      ? undefined
      : formatExactTime(i18n.locale, lastRunEndedAt);
  const chat = useDeskChat(agent.id, authState?.user.id ?? "");
  const model = latestModel(chat.state);
  const updateView = useMutation(
    orpc.agents.update.mutationOptions({
      onSuccess: async (saved) => {
        queryClient.setQueryData(
          orpc.agents.get.queryKey({ input: { agentId: saved.id } }),
          saved,
        );
        await queryClient.invalidateQueries({ queryKey: orpc.agents.key() });
      },
    }),
  );
  const chatHandle = useRef<AgentChatHandle>(null);
  const view = useViewLevel(agent.id, agent.viewLevel);
  const viewLevelName = useViewLevelLabels();
  const shownViewName = viewLevelName(view.level);
  const [panelTab, setPanelTab] = useState<PanelTab>(
    subagent === undefined ? "details" : "subagents",
  );

  const schedule = useAgentSchedule(agent.id);

  const heading = useRef<HTMLHeadingElement>(null);
  const [changed, setChanged] = useState<{
    state: "archived" | "revived";
    count: number;
  }>();
  const onSuccess = async (saved: AgentDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.agents.key() });
    setArchiving(false);
    setChanged((current) => ({
      state: saved.archivedAt === null ? "revived" : "archived",
      count: (current?.count ?? 0) + 1,
    }));
  };
  const changeCount = changed?.count;
  useEffect(() => {
    if (changeCount !== undefined) heading.current?.focus();
  }, [changeCount]);
  const archive = useMutation(
    orpc.agents.archive.mutationOptions({ onSuccess }),
  );
  const revive = useMutation(orpc.agents.revive.mutationOptions({ onSuccess }));

  const subagentsQuery = useSubagents(agent.id);
  const subagents = subagentsQuery.data?.subagents ?? [];
  const usageQuery = useLifetimeUsage({
    agentId: agent.id,
    working:
      !archived &&
      (activity?.working === true ||
        subagents.some((item) => item.status === "working")),
    endedAt:
      activityQuery.data === undefined
        ? undefined
        : (activity?.lastRunEndedAt?.getTime() ?? null),
    helperCount: subagentsQuery.data?.subagents.length,
  });
  const current = subagents.find((item) => item.conversationId === subagent);
  const starter =
    current === undefined
      ? undefined
      : subagents.find(
          (item) => item.conversationId === current.parentConversationId,
        )?.name;
  const [sheetOpen, setSheetOpen] = useState(false);
  // The chat stays laid out while a transcript covers it, so its scroller
  // keeps following new messages.
  const chatArea = useRef<HTMLDivElement>(null);
  const shownSubagent = useRef(subagent);
  useEffect(() => {
    if (shownSubagent.current !== undefined && subagent === undefined) {
      chatArea.current
        ?.querySelector<HTMLElement>("[data-slot=message-scroller-viewport]")
        ?.focus();
    }
    shownSubagent.current = subagent;
  }, [subagent]);
  const reviveButton = (
    <Button
      variant="outline"
      size="sm"
      isPending={revive.isPending}
      onClick={() => {
        revive.mutate({ agentId: agent.id });
      }}
    >
      <Trans>Revive agent</Trans>
    </Button>
  );
  const listFailed =
    subagentsQuery.isError && subagentsQuery.data === undefined;
  const subagentList = (onNavigate?: () => void) => (
    <>
      {subagentsQuery.isPending ? (
        <SkeletonRows rows={3} variant="prose" label={t`Loading subagents`} />
      ) : listFailed ? null : subagents.length === 0 ? (
        <EmptyState title={t`No subagents yet`} />
      ) : (
        <SubagentList
          agentName={agent.name}
          subagents={subagents}
          usage={usageQuery.data}
          agentPoolId={agent.poolId}
          selected={subagent}
          onNavigate={onNavigate}
        />
      )}
      {subagentsQuery.isError ? (
        <ErrorState
          message={t`The subagents could not be loaded.`}
          variant={listFailed ? "section" : "inline"}
          isRetrying={subagentsQuery.isFetching}
          onRetry={() => {
            void subagentsQuery.refetch();
          }}
        />
      ) : null}
    </>
  );
  const workingCount = subagents.filter(
    (item) => item.status === "working",
  ).length;
  const subagentCount = subagents.length;
  const hasSubagentCount = subagentsQuery.data !== undefined;

  const workingSubagents = subagents
    .filter((item) => item.status === "working")
    .map(({ conversationId, name }) => ({ conversationId, name }));
  const working =
    !archived && (activity?.working === true || workingSubagents.length > 0);
  const status = archived ? (
    <StateIndicator state="quiet">
      <Trans>Archived</Trans>
    </StateIndicator>
  ) : working ? (
    lastRunEndedAt === undefined ? (
      <StateIndicator state="working">
        <Trans>Working</Trans>
      </StateIndicator>
    ) : (
      <Tooltip>
        <TooltipTrigger
          aria-description={t`Last run ${lastRunExact}`}
          className="cursor-default rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <StateIndicator state="working">
            <Trans>Working</Trans>
          </StateIndicator>
        </TooltipTrigger>
        <TooltipContent>
          <Trans>
            Last run <RelativeTime date={lastRunEndedAt} />
          </Trans>
        </TooltipContent>
      </Tooltip>
    )
  ) : activityQuery.isPending || activityQuery.isError ? (
    <StateIndicator state="quiet">
      <Trans>State unavailable</Trans>
    </StateIndicator>
  ) : activity?.failed === true ? (
    <StateIndicator state="failed">
      {lastRunEndedAt === undefined ? (
        <Trans>Last turn failed</Trans>
      ) : (
        <span>
          <Trans>
            Last turn failed, <RelativeTime date={lastRunEndedAt} />
          </Trans>
        </span>
      )}
    </StateIndicator>
  ) : (
    <StateIndicator state="quiet">
      {lastRunEndedAt === undefined ? (
        <Trans>Idle, never run</Trans>
      ) : (
        <span>
          <Trans>
            Idle, last run <RelativeTime date={lastRunEndedAt} />
          </Trans>
        </span>
      )}
    </StateIndicator>
  );
  const details = (
    <>
      {scopes.isPending || activityQuery.isPending || pools.isPending ? (
        <SkeletonRows rows={3} label={t`Loading agent details`} />
      ) : (
        <AgentDetails
          agent={agent}
          machine={machine}
          kindLabel={kindLabels[agent.kind].label}
          pool={pool}
          model={
            model === undefined ? undefined : `${model.provider}/${model.model}`
          }
          usage={usageQuery.data}
          usageStatus={
            usageQuery.isError ? (
              <ErrorState
                message={t`Token usage could not be loaded.`}
                variant="inline"
                isRetrying={usageQuery.isFetching}
                onRetry={() => {
                  void usageQuery.refetch();
                }}
              />
            ) : null
          }
          creatorName={creator?.name}
        />
      )}
      {scopes.isError || activityQuery.isError || pools.isError ? (
        <ErrorState
          message={t`Agent details could not be loaded.`}
          isRetrying={
            scopes.isFetching || activityQuery.isFetching || pools.isFetching
          }
          onRetry={() => {
            void scopes.refetch();
            void activityQuery.refetch();
            void pools.refetch();
          }}
        />
      ) : null}
    </>
  );
  const panel = (onNavigate?: () => void) => (
    <SidePanel
      tab={panelTab}
      onTabChange={setPanelTab}
      scheduleCount={schedule.count}
      subagentCount={hasSubagentCount ? subagentCount : undefined}
      working={workingCount > 0}
      subagents={subagentList(onNavigate)}
      schedule={<AgentSchedule key={agent.id} schedule={schedule} />}
      details={details}
    />
  );

  return (
    <div className="@container/workspace flex h-[calc(100svh-3rem)] w-full min-w-0 flex-col">
      <section
        aria-label={t`Agent header`}
        className="shrink-0 border-b px-4 py-3 md:px-6"
      >
        <div className="flex min-w-0 items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <AgentAvatar kind={agent.kind} color={scope?.color} size={40} />
            <div className="min-w-0">
              <h1
                ref={heading}
                tabIndex={-1}
                title={agent.name}
                className="line-clamp-2 min-w-0 text-title [overflow-wrap:anywhere] outline-none"
              >
                {agent.name}
              </h1>
              <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                <span className="shrink-0">{status}</span>
                {scope === undefined ? null : (
                  <span className="min-w-0 font-medium text-foreground">
                    <ScopeLink scope={scope} compact />
                  </span>
                )}
                {agent.managesScope ? (
                  <span className="shrink-0">
                    <Trans>Manager</Trans>
                  </span>
                ) : null}
                {agent.administrator ? (
                  <span className="shrink-0">
                    <Trans>Administrator</Trans>
                  </span>
                ) : null}
                {agent.role === "" ? null : (
                  <span
                    className="min-w-0 truncate max-sm:hidden"
                    title={agent.role}
                  >
                    {agent.role}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
              <SheetTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="@min-[56rem]/workspace:hidden pointer-coarse:h-11"
                    aria-label={
                      !hasSubagentCount
                        ? t`Agent details`
                        : workingCount > 0
                          ? t`Subagents: ${subagentCount}, ${workingCount} working`
                          : t`Subagents: ${subagentCount}`
                    }
                  />
                }
              >
                <WorkflowIcon aria-hidden />
                <span className="max-sm:sr-only">
                  <Trans>Subagents</Trans>
                </span>
                <span className="min-w-2.5 tabular-nums">
                  {hasSubagentCount ? subagentCount : null}
                </span>
                {workingCount > 0 ? (
                  <span
                    aria-hidden
                    className="size-1.5 rounded-full bg-working motion-safe:animate-pulse"
                  />
                ) : null}
              </SheetTrigger>
              <SheetContent className="w-full gap-0 sm:max-w-sm">
                <SheetHeader>
                  <SheetTitle>
                    <span className="[overflow-wrap:anywhere]">
                      {agent.name}
                    </span>
                  </SheetTitle>
                  <SheetDescription className="sr-only">
                    <Trans>Details, schedule and subagents</Trans>
                  </SheetDescription>
                </SheetHeader>
                {panel(() => {
                  setSheetOpen(false);
                })}
              </SheetContent>
            </Sheet>
            <ActionsMenu label={t`Agent actions`}>
              {subagent === undefined ? (
                <>
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      <Trans>Transcript view</Trans>
                    </DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={view.level}
                      onValueChange={(level: ViewLevel) => {
                        chatHandle.current?.chooseView(level);
                      }}
                    >
                      {ViewLevel.options.map((option) => (
                        <DropdownMenuRadioItem key={option} value={option}>
                          {viewLevelName(option)}
                          {option === agent.viewLevel ? (
                            <PinIcon
                              role="img"
                              aria-label={t`Default`}
                              className="ms-auto size-3.5 fill-current text-muted-foreground"
                            />
                          ) : null}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                    {archived || view.level === agent.viewLevel ? null : (
                      <DropdownMenuItem
                        disabled={updateView.isPending}
                        onClick={() => {
                          chatHandle.current?.makeDefaultView(view.level);
                        }}
                      >
                        <PinIcon aria-hidden />
                        {t`Make ${shownViewName} the default`}
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                </>
              ) : null}
              {archived ? (
                <>
                  <DropdownMenuItem
                    onClick={() => {
                      revive.mutate({ agentId: agent.id });
                    }}
                  >
                    <ArchiveRestoreIcon aria-hidden />
                    <Trans>Revive agent</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setEditing(true);
                    }}
                  >
                    <PencilIcon aria-hidden />
                    <Trans>Edit agent</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setResetting(true);
                    }}
                  >
                    <RotateCcwIcon aria-hidden />
                    <Trans>Reset machine</Trans>
                  </DropdownMenuItem>
                </>
              ) : (
                <>
                  <DropdownMenuItem
                    onClick={() => {
                      setEditing(true);
                    }}
                  >
                    <PencilIcon aria-hidden />
                    <Trans>Edit agent</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => {
                      setResetting(true);
                    }}
                  >
                    <RotateCcwIcon aria-hidden />
                    <Trans>Reset machine</Trans>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => {
                      archive.reset();
                      setArchiving(true);
                    }}
                  >
                    <ArchiveIcon aria-hidden />
                    <Trans>Archive agent</Trans>
                  </DropdownMenuItem>
                </>
              )}
            </ActionsMenu>
          </div>
        </div>
        <p role="status" className="sr-only">
          {changed?.state === "archived" ? (
            <Trans>Agent archived</Trans>
          ) : changed?.state === "revived" ? (
            <Trans>Agent revived</Trans>
          ) : null}
        </p>
        {revive.isError ? (
          <div className="pt-3">
            <ErrorState
              message={t`The agent could not be revived.`}
              isRetrying={revive.isPending}
              onRetry={() => {
                revive.mutate({ agentId: agent.id });
              }}
            />
          </div>
        ) : null}
      </section>
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div
            ref={chatArea}
            className={cn(
              "flex min-h-0 flex-1 flex-col",
              subagent !== undefined && "invisible absolute inset-0",
            )}
            inert={subagent !== undefined}
          >
            <AgentChat
              key={agent.id}
              chat={chat}
              agentId={agent.id}
              agentName={agent.name}
              archived={archived}
              reviveAction={reviveButton}
              defaultLevel={agent.viewLevel}
              ref={chatHandle}
              makingDefaultView={updateView.isPending}
              onMakeDefaultView={(level) =>
                updateView.mutateAsync({ agentId: agent.id, viewLevel: level })
              }
              workingSubagents={workingSubagents}
            />
          </div>
          {subagent === undefined ? null : current === undefined ? (
            <SubagentUnavailable
              reason={
                subagentsQuery.data !== undefined
                  ? "missing"
                  : subagentsQuery.isError
                    ? "failed"
                    : "loading"
              }
              onRetry={() => {
                void subagentsQuery.refetch();
              }}
              isRetrying={subagentsQuery.isFetching}
            />
          ) : (
            <SubagentTranscript
              key={current.conversationId}
              agentId={agent.id}
              agentName={agent.name}
              subagent={current}
              starter={starter}
            />
          )}
        </div>
        <aside
          aria-label={t`Agent details`}
          className="hidden w-72 shrink-0 flex-col border-s @min-[56rem]/workspace:flex"
        >
          {panel()}
        </aside>
      </div>
      {editing ? (
        <AgentDialog
          agent={agent}
          onClose={() => {
            setEditing(false);
          }}
        />
      ) : null}
      <ResetMachineDialog
        agent={agent}
        open={resetting}
        onOpenChange={setResetting}
      />
      <AlertDialog
        open={archiving}
        onOpenChange={(open) => {
          if (!open) setArchiving(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Archive {agentName}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                The agent stops its current answer, drops its waiting messages
                and stops its machine. Its history and files stay, and you can
                revive it later.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {archive.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>The agent could not be archived. Try again.</Trans>
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>
              <Trans>Keep agent</Trans>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              isPending={archive.isPending}
              onClick={() => {
                archive.mutate({ agentId: agent.id });
              }}
            >
              <Trans>Archive agent</Trans>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

type UsageActivity = {
  agentId: string;
  working: boolean;
  endedAt: number | null | undefined;
  helperCount: number | undefined;
};

function useLifetimeUsage({
  agentId,
  working,
  endedAt,
  helperCount,
}: UsageActivity) {
  const query = useQuery({
    ...orpc.desks.subagentUsage.queryOptions({ input: { agentId } }),
    refetchInterval: working ? 5000 : false,
  });
  const { refetch } = query;
  const previous = useRef<UsageActivity | undefined>(undefined);
  useEffect(() => {
    const last = previous.current;
    previous.current = { agentId, working, endedAt, helperCount };
    if (last?.agentId !== agentId || working) return;
    const finishedTurn =
      last.endedAt !== undefined &&
      endedAt !== undefined &&
      endedAt !== last.endedAt;
    const newHelper =
      last.helperCount !== undefined &&
      helperCount !== undefined &&
      helperCount > last.helperCount;
    if (last.working || finishedTurn || newHelper) void refetch();
  }, [agentId, working, endedAt, helperCount, refetch]);
  return query;
}
