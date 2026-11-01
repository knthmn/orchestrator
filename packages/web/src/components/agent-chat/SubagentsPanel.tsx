import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ChatMessageView } from "@/components/agent-chat/ChatMessageView";
import { chatMessages } from "@/components/agent-chat/chatState";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { SubagentDto } from "@/definitions/subagent.defn";
import { useSubagentChat } from "@/hooks/useSubagentChat";
import { useTierLabels } from "@/hooks/useTierLabels";
import { orpc } from "@/lib/orpc";

const REFRESH_WHILE_WORKING_MS = 5000;

export function SubagentsPanel({
  agentId,
  agentName,
  changes,
}: {
  agentId: string;
  agentName: string;
  changes: number;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<number | undefined>();
  const query = useQuery({
    ...orpc.desks.subagents.queryOptions({ input: { agentId } }),
    refetchInterval: (current) =>
      current.state.data?.subagents.some(
        (subagent) => subagent.status === "working",
      ) === true
        ? REFRESH_WHILE_WORKING_MS
        : false,
  });
  const queryKey = orpc.desks.subagents.queryKey({ input: { agentId } });
  useEffect(() => {
    void queryClient.invalidateQueries({
      queryKey: orpc.desks.subagents.queryKey({ input: { agentId } }),
    });
  }, [changes, agentId, queryClient]);

  const subagents = query.data?.subagents ?? [];
  if (query.isError && query.data === undefined) {
    return (
      <p role="alert" className="text-sm text-destructive">
        <Trans>The subagents could not be loaded.</Trans>{" "}
        <Button
          variant="link"
          size="xs"
          isPending={query.isFetching}
          onClick={() => {
            void query.refetch();
          }}
        >
          <Trans>Try again</Trans>
        </Button>
      </p>
    );
  }
  if (subagents.length === 0) return null;
  const count = subagents.length;
  const current = subagents.find(
    (subagent) => subagent.conversationId === selected,
  );
  const currentName = current?.name;

  return (
    <Sheet
      onOpenChange={(open) => {
        if (!open) setSelected(undefined);
      }}
    >
      <SheetTrigger render={<Button variant="outline" size="sm" />}>
        <Trans>Subagents ({count})</Trans>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>
            {current === undefined ? (
              <Trans>Subagents of {agentName}</Trans>
            ) : (
              <Trans>Subagent {currentName}</Trans>
            )}
          </SheetTitle>
          <SheetDescription>
            {current === undefined ? (
              <Trans>
                Helpers {agentName} started. Their results arrive in the chat.
              </Trans>
            ) : (
              current.task
            )}
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
          {current === undefined ? (
            <SubagentList
              subagents={subagents}
              onSelect={(conversationId) => {
                setSelected(conversationId);
              }}
            />
          ) : (
            <SubagentTranscript
              key={current.conversationId}
              agentId={agentId}
              subagent={current}
              onBack={() => {
                setSelected(undefined);
              }}
              onStopped={() => {
                void queryClient.invalidateQueries({ queryKey });
              }}
            />
          )}
        </div>
        {query.isError ? (
          <p role="alert" className="px-4 pb-4 text-sm text-destructive">
            {t`The subagents could not be loaded.`}
          </p>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SubagentList({
  subagents,
  onSelect,
}: {
  subagents: SubagentDto[];
  onSelect: (conversationId: number) => void;
}) {
  const names = new Map(
    subagents.map((subagent) => [subagent.conversationId, subagent.name]),
  );
  return (
    <ul className="flex flex-col gap-2">
      {subagents.map((subagent) => {
        const parent = names.get(subagent.parentConversationId);
        return (
          <li key={subagent.conversationId}>
            <button
              type="button"
              onClick={() => {
                onSelect(subagent.conversationId);
              }}
              className="flex w-full flex-col items-start gap-1 rounded-md border px-3 py-2 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="font-medium break-words">{subagent.name}</span>
                <SubagentDetails subagent={subagent} />
              </span>
              <span className="line-clamp-2 text-xs text-muted-foreground">
                {subagent.task}
              </span>
              {parent === undefined ? null : (
                <span className="text-xs text-muted-foreground">
                  <Trans>Started by subagent {parent}</Trans>
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SubagentDetails({ subagent }: { subagent: SubagentDto }) {
  const { t } = useLingui();
  const { tierName } = useTierLabels();
  const tier = subagent.tier === null ? undefined : tierName(subagent.tier);
  return (
    <span className="shrink-0 text-xs text-muted-foreground">
      {[
        subagent.status === "working" ? t`Working` : t`Idle`,
        tier === undefined ? undefined : t`${tier} tier`,
      ]
        .filter((part) => part !== undefined)
        .join(" · ")}
    </span>
  );
}

function SubagentTranscript({
  agentId,
  subagent,
  onBack,
  onStopped,
}: {
  agentId: string;
  subagent: SubagentDto;
  onBack: () => void;
  onStopped: () => void;
}) {
  const { t } = useLingui();
  const { state, connected, missing } = useSubagentChat(
    agentId,
    subagent.conversationId,
  );
  const messages = chatMessages(state);
  const name = subagent.name;
  const stop = useMutation(
    orpc.desks.stopSubagent.mutationOptions({ onSuccess: onStopped }),
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="link" size="sm" onClick={onBack}>
          <Trans>All subagents</Trans>
        </Button>
        <div className="flex items-center gap-2">
          <SubagentDetails subagent={subagent} />
          {subagent.status === "working" ? (
            <Button
              variant="outline"
              size="sm"
              isPending={stop.isPending}
              onClick={() => {
                stop.mutate({
                  agentId,
                  conversationId: subagent.conversationId,
                });
              }}
            >
              <Trans>Stop</Trans>
            </Button>
          ) : null}
        </div>
      </div>
      {stop.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The subagent did not stop. Try again.</Trans>
        </p>
      ) : null}
      <p role="status" className="text-sm text-muted-foreground">
        {missing ? (
          <Trans>This subagent no longer exists.</Trans>
        ) : !connected ? (
          <Trans>Connection lost. Reconnecting.</Trans>
        ) : !state.loaded ? (
          <Trans>Loading the transcript</Trans>
        ) : state.running ? (
          <Trans>Working</Trans>
        ) : null}
      </p>
      {!state.loaded ? null : (
        <ol
          aria-label={t`Transcript of ${name}`}
          className="flex flex-col gap-3"
        >
          {messages.map((message) => (
            <li key={message.key}>
              <ChatMessageView
                message={message}
                agentLabel={subagent.name}
                transcript
              />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
