import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  PencilIcon,
  RotateCcwIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AgentChat } from "@/components/agent-chat/AgentChat";
import {
  SubagentList,
  SubagentTranscript,
  SubagentUnavailable,
  useSubagents,
} from "@/components/agent-chat/Subagents";
import { AgentAvatarById } from "@/components/agent/AgentAvatar";
import { DefaultAgentError } from "@/components/DefaultAgentError";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { AgentDto } from "@/definitions/agent.defn";
import { usePoolNames } from "@/hooks/usePoolNames";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { AgentDialog } from "./AgentDialog";
import { ResetMachineDialog } from "./ResetMachineDialog";

export function AgentPage({
  agent,
  subagent,
}: {
  agent: AgentDto;
  subagent?: number | undefined;
}) {
  const { t } = useLingui();
  const { poolName } = usePoolNames();
  const queryClient = useQueryClient();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scope = scopes.data?.scopes.find((item) => item.id === agent.scopeId);
  const { data: authState } = authClient.useSession();
  const [editing, setEditing] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const archived = agent.archivedAt !== null;
  const agentName = agent.name;
  const pool = poolName(agent.poolId) ?? t`Unavailable`;
  const details = [agent.role, t`Pool: ${pool}`]
    .filter((part) => part !== "")
    .join(" · ");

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
  const subagentList = (onNavigate?: () => void) =>
    listFailed ? (
      <p role="alert" className="px-3 text-sm text-destructive">
        <Trans>The subagents could not be loaded.</Trans>{" "}
        <Button
          variant="link"
          size="xs"
          isPending={subagentsQuery.isFetching}
          onClick={() => {
            void subagentsQuery.refetch();
          }}
        >
          <Trans>Try again</Trans>
        </Button>
      </p>
    ) : (
      <SubagentList
        agentName={agent.name}
        subagents={subagents}
        selected={subagent}
        onNavigate={onNavigate}
      />
    );
  const workingCount = subagents.filter(
    (item) => item.status === "working",
  ).length;
  const subagentCount = subagents.length;
  const showSubagents = subagentCount > 0 || listFailed;

  return (
    <div className="flex h-[calc(100svh-3rem)] flex-col md:h-svh">
      <header className="shrink-0 border-b">
        <div className="flex items-center gap-2 px-4 py-2.5 md:px-6">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <AgentAvatarById agentId={agent.id} size={32} />
              <h1
                ref={heading}
                tabIndex={-1}
                className="truncate text-base font-semibold outline-none"
                title={agent.name}
              >
                {agent.name}
              </h1>
              {archived ? (
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
                  <Trans>Archived</Trans>
                </span>
              ) : null}
            </div>
            <p
              className="truncate text-xs text-muted-foreground"
              title={details}
            >
              {details}
              {scope === undefined ? null : (
                <>
                  {" · "}
                  <ScopeLink scope={scope} />
                </>
              )}
            </p>
          </div>
          {showSubagents ? (
            <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
              <SheetTrigger
                render={
                  <Button
                    variant="outline"
                    size="sm"
                    className="xl:hidden pointer-coarse:h-11"
                    aria-label={
                      listFailed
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
                {listFailed ? null : (
                  <span className="tabular-nums">{subagentCount}</span>
                )}
                {workingCount > 0 ? (
                  <span
                    aria-hidden
                    className="size-1.5 animate-pulse rounded-full bg-emerald-500 motion-reduce:animate-none"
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
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="pointer-coarse:size-11"
                  aria-label={t`Agent actions`}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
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
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p role="status" className="sr-only">
          {changed?.state === "archived" ? (
            <Trans>Agent archived</Trans>
          ) : changed?.state === "revived" ? (
            <Trans>Agent revived</Trans>
          ) : null}
        </p>
        {revive.isError ? (
          <p
            role="alert"
            className="px-4 pb-2 text-sm text-destructive md:px-6"
          >
            <Trans>The agent could not be revived. Try again.</Trans>
          </p>
        ) : null}
      </header>
      <div className="flex min-h-0 flex-1">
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
        {showSubagents ? (
          <aside
            aria-labelledby="agent-subagents-heading"
            className="hidden w-80 shrink-0 flex-col border-s xl:flex"
          >
            <div className="px-5 pt-4 pb-2">
              <h2
                id="agent-subagents-heading"
                className="text-sm font-semibold"
              >
                <Trans>Subagents</Trans>{" "}
                {listFailed ? null : (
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
        ) : null}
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
