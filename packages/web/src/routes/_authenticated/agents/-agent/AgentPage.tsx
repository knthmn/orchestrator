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
import { type ReactNode, useEffect, useRef, useState } from "react";

import { AgentChat } from "@/components/agent-chat/AgentChat";
import { AttentionBanner } from "@/components/agent-chat/AttentionBanner";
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
import { DialogBody } from "@/components/ui/dialog";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { AgentDto } from "@/definitions/agent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { AgentDialog } from "./AgentDialog";
import { AgentMetricFacts } from "./AgentMetricFacts";
import { ResetMachineDialog } from "./ResetMachineDialog";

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
  const work = archived
    ? "quiet"
    : activity?.working === true
      ? "working"
      : activity?.failed === true
        ? "failed"
        : "quiet";
  const workLabel = archived
    ? t`Archived`
    : activity?.working === true
      ? t`Working`
      : activity?.failed === true
        ? t`Last turn failed`
        : activityQuery.isPending || activityQuery.isError
          ? t`State unavailable`
          : t`Idle`;
  const memory =
    machine?.memoryUsedBytes === undefined ||
    machine.memoryTotalBytes === undefined
      ? undefined
      : `${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(machine.memoryUsedBytes / 1024 ** 3)} / ${new Intl.NumberFormat(i18n.locale, { maximumFractionDigits: 1 }).format(machine.memoryTotalBytes / 1024 ** 3)} GiB`;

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

  const facts = (
    <>
      {scopes.isPending || activityQuery.isPending || pools.isPending ? (
        <SkeletonRows rows={1} label={t`Loading agent details`} />
      ) : (
        <Facts className="grid-cols-2 @min-[40rem]/workspace:grid-cols-4">
          <Fact label={t`Scope`}>
            {scope === undefined ? t`Unavailable` : <ScopeLink scope={scope} />}
            {agent.managesScope ? (
              <>
                {" "}
                <Trans>(manager)</Trans>
              </>
            ) : null}
            {scope?.defaultAgentId === agent.id ? (
              <>
                {" "}
                <Trans>(default)</Trans>
              </>
            ) : null}
          </Fact>
          <Fact label={t`Pool`}>{pool ?? t`Unavailable`}</Fact>
          <Fact label={t`Machine`}>
            {machine === undefined
              ? t`Unavailable`
              : machine.state === "on"
                ? t`Running`
                : machine.state === "starting"
                  ? t`Starting`
                  : t`Off`}
            {memory === undefined ? null : (
              <span className="block text-xs text-muted-foreground tabular-nums">
                {memory}
              </span>
            )}
          </Fact>
          <Fact label={t`Last run`}>
            {activityQuery.isError ? (
              <Trans>Unavailable</Trans>
            ) : activity?.working === true ? (
              <Trans>Now</Trans>
            ) : activity?.lastRunEndedAt === undefined ? (
              <Trans>Never</Trans>
            ) : (
              <RelativeTime date={activity.lastRunEndedAt} />
            )}
          </Fact>
          <AgentMetricFacts agentId={agent.id} />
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

  return (
    <div className="@container/workspace flex h-[calc(100svh-3rem)] w-full min-w-0 flex-col md:h-svh">
      <section
        aria-label={t`Agent details`}
        className="max-h-[45svh] shrink-0 overflow-y-auto border-b outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div className="flex items-start gap-3 px-4 pt-5 pb-4 md:px-6 [@media(max-height:700px)]:pt-3 [@media(max-height:700px)]:pb-3">
          <div className="min-w-0 flex-1">
            <PageHeader
              title={
                <span className="flex max-w-full min-w-0 items-center gap-3">
                  <AgentAvatar
                    kind={agent.kind}
                    color={scope?.color}
                    size={40}
                  />
                  <span
                    className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]"
                    title={agent.name}
                  >
                    {agent.name}
                  </span>
                </span>
              }
              identifier={`#${agent.address}`}
              status={<StateIndicator state={work}>{workLabel}</StateIndicator>}
              description={
                agent.role === "" ? undefined : (
                  <span
                    className="hidden @min-[40rem]/workspace:[@media(min-height:701px)]:line-clamp-2"
                    title={agent.role}
                  >
                    {agent.role}
                  </span>
                )
              }
              headingProps={{
                ref: heading,
                tabIndex: -1,
                className: "min-w-0 max-w-full",
              }}
            />
          </div>
          <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
            <SheetTrigger
              render={
                <Button
                  variant="outline"
                  size="sm"
                  className="@min-[56rem]/workspace:hidden pointer-coarse:h-11"
                  aria-label={
                    !hasSubagentCount
                      ? t`Subagents`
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
                  className="size-1.5 animate-pulse rounded-full bg-working motion-reduce:animate-none"
                />
              ) : null}
            </SheetTrigger>
            <SheetContent className="w-full gap-2 sm:max-w-sm">
              <SheetHeader>
                <SheetTitle>
                  <Trans>Subagents</Trans>
                </SheetTitle>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
                {subagentList(() => {
                  setSheetOpen(false);
                })}
              </div>
            </SheetContent>
          </Sheet>
          {subagent === undefined ? null : (
            <AgentDetails agent={agent} facts={facts} />
          )}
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
        <div className="space-y-4 px-4 pb-4 md:px-6">
          {archived ? null : <AttentionBanner agentId={agent.id} />}
          <div className="hidden @min-[40rem]/workspace:[@media(min-height:701px)]:block">
            {facts}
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
              toolbarStart={
                subagent === undefined ? (
                  <AgentDetails agent={agent} facts={facts} />
                ) : undefined
              }
              key={agent.id}
              agentId={agent.id}
              agentName={agent.name}
              userId={authState?.user.id ?? ""}
              archived={archived}
              reviveAction={reviveButton}
              defaultLevel={agent.viewLevel}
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
          aria-labelledby="agent-subagents-heading"
          className="hidden w-64 shrink-0 flex-col border-s @min-[56rem]/workspace:flex"
        >
          <div className="px-5 pt-4 pb-2">
            <h2 id="agent-subagents-heading" className="text-sm font-semibold">
              <Trans>Subagents</Trans>{" "}
              {!hasSubagentCount ? null : (
                <span className="font-normal text-muted-foreground tabular-nums">
                  {subagentCount}
                </span>
              )}
            </h2>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
            {subagentList()}
          </div>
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

function AgentDetails({ agent, facts }: { agent: AgentDto; facts: ReactNode }) {
  const { t } = useLingui();
  return (
    <Sheet>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11 @min-[40rem]/workspace:[@media(min-height:701px)]:hidden"
            aria-label={t`Agent details`}
          />
        }
      >
        <Trans>Details</Trans>
      </SheetTrigger>
      <SheetContent className="w-full gap-2 sm:max-w-sm">
        <SheetHeader>
          <SheetTitle>
            <Trans>Agent details</Trans>
          </SheetTitle>
          <SheetDescription className="[overflow-wrap:anywhere]">
            {agent.name}
          </SheetDescription>
        </SheetHeader>
        <DialogBody className="min-h-0 flex-1 space-y-4 px-4 pb-4">
          {agent.role === "" ? null : (
            <Facts>
              <Fact label={t`Role`}>{agent.role}</Fact>
            </Facts>
          )}
          {facts}
        </DialogBody>
      </SheetContent>
    </Sheet>
  );
}
