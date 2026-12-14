import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  PencilIcon,
  RotateCcwIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AgentChat } from "@/components/agent-chat/AgentChat";
import { AttentionBanner } from "@/components/agent-chat/AttentionBanner";
import { latestModel } from "@/components/agent-chat/chatState";
import {
  SubagentList,
  SubagentTranscript,
  SubagentUnavailable,
  useSubagents,
} from "@/components/agent-chat/Subagents";
import { SubagentUsageSummary } from "@/components/agent-chat/SubagentUsage";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { useAgentKindLabels } from "@/components/agent/agentKindLabels";
import { DefaultAgentError } from "@/components/DefaultAgentError";
import { ActionsMenu } from "@/components/page/ActionsMenu";
import { Fact, Facts } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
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
  DropdownMenuItem,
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
import type { AgentDto } from "@/definitions/agent.defn";
import { useDeskChat } from "@/hooks/useDeskChat";
import { usePoolNames } from "@/hooks/usePoolNames";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { AgentDialog } from "./AgentDialog";
import { AgentMetric } from "./AgentMetric";
import { ResetMachineDialog } from "./ResetMachineDialog";
import { type PanelTab, SidePanel } from "./SidePanel";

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
  const memory =
    machine?.memoryUsedBytes === undefined ||
    machine.memoryTotalBytes === undefined
      ? undefined
      : `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(machine.memoryUsedBytes / 1024 ** 3)} / ${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(machine.memoryTotalBytes / 1024 ** 3)} GiB`;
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
  const [viewSlot, setViewSlot] = useState<HTMLDivElement | null>(null);
  const [panelTab, setPanelTab] = useState<PanelTab>("subagents");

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
      <div className="px-3 pb-2">
        {usageQuery.isPending ? (
          <SkeletonRows rows={1} label={t`Loading token usage`} />
        ) : usageQuery.data !== undefined ? (
          <SubagentUsageSummary usage={usageQuery.data} />
        ) : null}
        {usageQuery.isError ? (
          <ErrorState
            message={t`Token usage could not be loaded.`}
            variant="inline"
            isRetrying={usageQuery.isFetching}
            onRetry={() => {
              void usageQuery.refetch();
            }}
          />
        ) : null}
      </div>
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
  const machineLabel =
    machine === undefined
      ? t`Machine unavailable`
      : machine.state === "on"
        ? t`Machine on`
        : machine.state === "starting"
          ? t`Machine starting`
          : t`Machine off`;
  const modelName = model?.model;
  const details = (
    <>
      {scopes.isPending || activityQuery.isPending || pools.isPending ? (
        <SkeletonRows rows={1} label={t`Loading agent details`} />
      ) : (
        <Facts className="grid-cols-1 gap-y-3">
          <Fact label={t`Kind`}>{kindLabels[agent.kind].label}</Fact>
          <Fact label={t`Tags`}>
            {agent.tags.length === 0
              ? t`None`
              : new Intl.ListFormat(i18n.locale, {
                  style: "short",
                  type: "unit",
                }).format(agent.tags)}
          </Fact>
          <Fact label={t`Created by`}>
            {agent.createdByAgentId === null ? (
              t`None`
            ) : (
              <Link
                to="/agents/$agentId"
                params={{ agentId: agent.createdByAgentId }}
                className="underline underline-offset-4"
              >
                {creator?.name ?? agent.createdByAgentId}
              </Link>
            )}
          </Fact>
          <Fact label={t`Created`}>
            <RelativeTime date={agent.createdAt} />
          </Fact>
          <Fact label={t`Model`}>
            {pool === undefined ? t`Unavailable` : t`Pool ${pool}`}
            {model === undefined ? null : (
              <span className="block font-mono text-xs break-all text-muted-foreground">
                {model.provider}/{model.model}
              </span>
            )}
          </Fact>
          <Fact label={t`Machine`}>
            {machineLabel}
            {memory === undefined ? null : (
              <span className="block text-xs text-muted-foreground tabular-nums">
                {t`Memory ${memory}`}
              </span>
            )}
          </Fact>
          <Fact label={t`Usage`}>
            <span className="flex flex-col items-start gap-1">
              <AgentMetric agentId={agent.id} metric="machine_cpu_percent" />
              <AgentMetric agentId={agent.id} metric="machine_memory_bytes" />
            </span>
          </Fact>
          <Fact label={t`Tokens`}>
            {usageQuery.data === undefined ? (
              t`Unavailable`
            ) : (
              <SubagentUsageSummary usage={usageQuery.data} />
            )}
          </Fact>
          <Fact label={t`Address`}>
            <span className="font-mono text-xs">#{agent.address}</span>
          </Fact>
        </Facts>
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
      subagentCount={hasSubagentCount ? subagentCount : undefined}
      working={workingCount > 0}
      subagents={subagentList(onNavigate)}
      details={details}
    />
  );

  return (
    <div className="@container/workspace flex h-[calc(100svh-3rem)] w-full min-w-0 flex-col">
      <section
        aria-label={t`Agent header`}
        className="max-h-[45svh] shrink-0 overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div className="space-y-1.5 px-4 pt-3 pb-3 md:px-6">
          <div className="flex min-h-8 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-x-1.5 text-sm font-medium">
              {scope === undefined ? null : <ScopeLink scope={scope} compact />}
              {agent.managesScope ? (
                <span className="shrink-0">
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·{" "}
                  </span>
                  <Trans>Manager</Trans>
                </span>
              ) : null}
              {scope?.defaultAgentId === agent.id ? (
                <span className="shrink-0">
                  <span aria-hidden="true" className="text-muted-foreground">
                    ·{" "}
                  </span>
                  <Trans>Default</Trans>
                </span>
              ) : null}
              <span className="ms-1.5 shrink-0">{status}</span>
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
                          ? t`Subagents and details`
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
                      <Trans>Subagents and details</Trans>
                    </SheetTitle>
                    <SheetDescription className="[overflow-wrap:anywhere]">
                      {agent.name}
                    </SheetDescription>
                  </SheetHeader>
                  {panel(() => {
                    setSheetOpen(false);
                  })}
                </SheetContent>
              </Sheet>
              <ActionsMenu label={t`Agent actions`}>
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
          <PageHeader
            title={
              <span className="flex max-w-full min-w-0 items-center gap-3">
                <AgentAvatar kind={agent.kind} color={scope?.color} size={40} />
                <span
                  className="line-clamp-2 min-w-0 [overflow-wrap:anywhere] [@media(max-height:44rem)]:line-clamp-1"
                  title={agent.name}
                >
                  {agent.name}
                </span>
              </span>
            }
            headingProps={{
              ref: heading,
              tabIndex: -1,
              className: "min-w-0 max-w-full",
            }}
          />
          {agent.role === "" ? null : (
            <div className="flex min-w-0 items-baseline gap-x-3 text-sm [@media(max-height:44rem)]:hidden">
              <p
                className="line-clamp-2 min-w-0 flex-1 text-pretty [overflow-wrap:anywhere] text-muted-foreground"
                title={agent.role}
              >
                {agent.role}
              </p>
              <span className="hidden shrink-0 font-mono text-xs text-muted-foreground @min-[48rem]/workspace:inline">
                #{agent.address}
              </span>
            </div>
          )}
        </div>
        {archived ? null : (
          <div className="px-4 pb-3 empty:hidden md:px-6">
            <AttentionBanner agentId={agent.id} />
          </div>
        )}
        <p role="status" className="sr-only">
          {changed?.state === "archived" ? (
            <Trans>Agent archived</Trans>
          ) : changed?.state === "revived" ? (
            <Trans>Agent revived</Trans>
          ) : null}
        </p>
        {revive.isError ? (
          <div className="px-4 pb-4 md:px-6">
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
      <div className="flex min-h-11 shrink-0 items-center justify-between gap-x-4 border-y px-4 py-1.5 md:px-6 pointer-coarse:py-0">
        <div className="flex min-w-0 flex-1 items-center gap-x-4 overflow-hidden whitespace-nowrap">
          <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span
              aria-hidden
              className={cn(
                "size-2 rounded-full",
                machine?.state === "on"
                  ? "bg-success"
                  : machine?.state === "starting"
                    ? "bg-working"
                    : "border border-muted-foreground",
              )}
            />
            {machineLabel}
          </span>
          {machine?.state === "on" ? (
            <>
              <AgentMetric
                agentId={agent.id}
                metric="machine_cpu_percent"
                className="[&_[data-slot=chart]]:hidden @min-[64rem]/workspace:[&_[data-slot=chart]]:flex"
              />
              <AgentMetric
                agentId={agent.id}
                metric="machine_memory_bytes"
                className="[&_[data-slot=chart]]:hidden @min-[64rem]/workspace:[&_[data-slot=chart]]:flex"
              />
            </>
          ) : null}
          {pool === undefined ? null : (
            <span className="hidden min-w-0 items-baseline gap-1 text-xs text-muted-foreground @min-[32rem]/workspace:inline-flex">
              <span>
                <Trans>Pool</Trans>
              </span>
              <span className="text-foreground">{pool}</span>
              {modelName === undefined ? null : (
                <span className="hidden min-w-0 truncate font-mono @min-[48rem]/workspace:inline">
                  {modelName}
                </span>
              )}
            </span>
          )}
        </div>
        <div
          ref={setViewSlot}
          className={cn("shrink-0", subagent !== undefined && "hidden")}
        />
      </div>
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
              viewSwitchContainer={viewSlot}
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
          aria-label={t`Subagents and details`}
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
              {isDefinedError(archive.error) &&
              archive.error.code === "AGENT_IS_DEFAULT" ? (
                <DefaultAgentError scope={archive.error.data.scope} />
              ) : (
                <Trans>The agent could not be archived. Try again.</Trans>
              )}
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
