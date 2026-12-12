import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  type ReactNode,
  type SubmitEvent,
  useId,
  useRef,
  useState,
} from "react";

import { useAttention } from "@/components/agent-attention/useAttention";
import { ChatMarkdown } from "@/components/agent-chat/ChatMarkdown";
import { AgentAvatar } from "@/components/agent/AgentAvatar";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import { ScopePicker } from "@/components/ui/scope-picker";
import { Textarea } from "@/components/ui/textarea";
import type { AgentDto } from "@/definitions/agent.defn";
import type { AttentionEntryDto } from "@/definitions/attention.defn";
import type { ScopeColor } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { isWithin } from "@/lib/scopeTree";

export function InboxPage({
  scope,
  onScopeChange,
}: {
  scope: string | undefined;
  onScopeChange: (scope: string | undefined) => void;
}) {
  const { t } = useLingui();
  const attention = useAttention();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const selectedScope = scopeList.find((item) => item.slug === scope);
  const unknownScope =
    scope !== undefined && scopes.isSuccess && selectedScope === undefined;
  const entries = (attention.data?.entries ?? [])
    .filter(
      (entry) =>
        selectedScope === undefined ||
        isWithin(scopeList, entry.scopeId, selectedScope.id),
    )
    .toSorted(
      (a, b) =>
        a.since.getTime() - b.since.getTime() ||
        a.agentName.localeCompare(b.agentName),
    );
  const groups = Map.groupBy(entries, (entry) => entry.scopeId);
  const failed = attention.isError || scopes.isError || agents.isError;
  const unavailable =
    (attention.isError && attention.data === undefined) ||
    (scopes.isError && scopes.data === undefined) ||
    (agents.isError && agents.data === undefined);
  const pending = attention.isPending || scopes.isPending || agents.isPending;

  return (
    <Page>
      <PageHeader title={<Trans>Inbox</Trans>} />
      <ListToolbar>
        <ScopePicker
          variant="filter"
          scopes={scopeList}
          value={selectedScope?.id ?? scope ?? null}
          onValueChange={(id) => {
            onScopeChange(scopeList.find((item) => item.id === id)?.slug);
          }}
        />
      </ListToolbar>
      {failed ? (
        <ErrorState
          variant={unavailable ? "section" : "inline"}
          message={<Trans>The inbox could not be loaded.</Trans>}
          onRetry={() => {
            void attention.refetch();
            void scopes.refetch();
            void agents.refetch();
          }}
          isRetrying={
            attention.isFetching || scopes.isFetching || agents.isFetching
          }
        />
      ) : null}
      {unavailable ? null : pending ? (
        <SkeletonRows variant="prose" label={t`Loading the inbox`} />
      ) : unknownScope ? (
        <EmptyState
          title={
            <Trans>
              There is no scope {scope}. Choose a scope or show all scopes.
            </Trans>
          }
          action={
            <Button
              variant="outline"
              onClick={() => {
                onScopeChange(undefined);
              }}
            >
              <Trans>Show all scopes</Trans>
            </Button>
          }
        />
      ) : entries.length === 0 ? (
        <EmptyState
          title={<Trans>No agent needs attention.</Trans>}
          action={
            scope === undefined ? (
              <Link to="/agents" className="text-sm underline">
                <Trans>View agents</Trans>
              </Link>
            ) : (
              <Button
                variant="outline"
                onClick={() => {
                  onScopeChange(undefined);
                }}
              >
                <Trans>Show all scopes</Trans>
              </Button>
            )
          }
        />
      ) : (
        <div>
          <p role="status" className="mb-4 text-sm text-muted-foreground">
            <Plural
              value={entries.length}
              one="# agent needs attention"
              other="# agents need attention"
            />
          </p>
          {[...groups].map(([scopeId, items]) => {
            const groupScope = scopeList.find((item) => item.id === scopeId);
            return (
              <Section
                key={scopeId}
                count={items.length}
                title={
                  <Link
                    to="/scopes/$scope"
                    params={{ scope: groupScope?.slug ?? "organization" }}
                    className="inline-flex max-w-full items-center gap-2 [overflow-wrap:anywhere] hover:underline"
                  >
                    <ScopeDot color={groupScope?.color} />
                    {groupScope?.name ?? t`Unknown scope`}
                  </Link>
                }
              >
                <ul className="divide-y border-y">
                  {items.map((entry) => (
                    <AttentionRow
                      key={entry.agentId}
                      entry={entry}
                      agent={agents.data?.agents.find(
                        (item) => item.id === entry.agentId,
                      )}
                      color={groupScope?.color}
                    />
                  ))}
                </ul>
              </Section>
            );
          })}
        </div>
      )}
    </Page>
  );
}

function AttentionRow({
  entry,
  agent,
  color,
}: {
  entry: AttentionEntryDto;
  agent: AgentDto | undefined;
  color: ScopeColor | undefined;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const replyId = useId();
  const replyStatusId = useId();
  const replyBox = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState(false);
  const [emptyHint, setEmptyHint] = useState(false);
  const reply = useMutation(
    orpc.desks.send.mutationOptions({
      onSuccess: () => {
        setDraft("");
        setSent(true);
      },
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: orpc.desks.attention.key() }),
    }),
  );
  const agentName = entry.agentName;
  const repliedBy = entry.lastReply?.name ?? "";
  const archived =
    reply.error !== null &&
    isDefinedError(reply.error) &&
    reply.error.code === "AGENT_ARCHIVED";
  const sendReply = () => {
    if (reply.isPending) return;
    const content = draft.trim();
    setSent(false);
    if (content === "") {
      setEmptyHint(true);
      replyBox.current?.focus();
      return;
    }
    setEmptyHint(false);
    reply.mutate({
      agentId: entry.agentId,
      content,
      requestId:
        reply.isError && reply.variables?.content === content
          ? reply.variables.requestId
          : crypto.randomUUID(),
    });
  };
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    sendReply();
  };
  return (
    <li
      aria-label={t`${agentName} needs attention`}
      className="min-w-0 space-y-3 py-4"
    >
      <div className="flex items-start gap-3">
        <AgentAvatar icon={agent?.icon} color={color} size={32} />
        <div className="min-w-0 flex-1">
          <Link
            to="/agents/$agentId"
            params={{ agentId: entry.agentId }}
            aria-label={t`Open the desk of ${agentName}`}
            className="text-sm font-medium break-words hover:underline"
          >
            {agentName}
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
            <StateIndicator state="attention">
              <Trans>Needs attention</Trans>
            </StateIndicator>
            <span className="text-xs text-muted-foreground">
              <RelativeTime date={entry.since} />
            </span>
          </div>
        </div>
      </div>
      <div className="max-w-prose min-w-0 space-y-3 [overflow-wrap:anywhere]">
        <InboxPreview
          text={entry.reason}
          expandLabel={<Trans>Show the whole reason</Trans>}
        />
        {entry.lastReply === null ? null : (
          <p className="text-xs text-muted-foreground">
            <Trans>{repliedBy} replied</Trans>{" "}
            <RelativeTime date={entry.lastReply.at} />
          </p>
        )}
        {entry.lastMessage === null ? null : (
          <div className="space-y-2 border-s-2 ps-4">
            <p className="text-xs text-muted-foreground">
              <Trans>Last message</Trans>{" "}
              <RelativeTime date={entry.lastMessage.at} />
            </p>
            <InboxPreview
              text={entry.lastMessage.text}
              expandLabel={<Trans>Show the whole message</Trans>}
            />
          </div>
        )}
        <form onSubmit={onSubmit} className="space-y-2">
          <label htmlFor={replyId} className="block text-sm font-medium">
            <Trans>Reply</Trans>
          </label>
          <Textarea
            ref={replyBox}
            id={replyId}
            aria-invalid={emptyHint || undefined}
            aria-describedby={replyStatusId}
            rows={1}
            className="max-h-40 min-h-11"
            aria-label={t`Reply on the desk of ${agentName}`}
            readOnly={reply.isPending}
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              setSent(false);
              setEmptyHint(false);
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              <Trans>A reply does not clear the attention status.</Trans>
            </p>
            <Button
              type="submit"
              size="sm"
              className="pointer-coarse:h-11"
              isPending={reply.isPending}
            >
              <Trans>Send</Trans>
            </Button>
          </div>
        </form>
        <p id={replyStatusId} role="status" className="text-xs empty:hidden">
          {sent ? (
            <span className="text-muted-foreground">
              <Trans>Sent to the desk of {agentName}.</Trans>
            </span>
          ) : emptyHint ? (
            <span className="text-destructive">
              <Trans>Write a reply first.</Trans>
            </span>
          ) : null}
        </p>
        {reply.isError ? (
          archived ? (
            <p role="alert" className="text-sm text-failed">
              <Trans>This agent is archived.</Trans>
            </p>
          ) : (
            <InlineError
              message={<Trans>The reply was not sent. Try again.</Trans>}
              onRetry={sendReply}
              isRetrying={reply.isPending}
            />
          )
        ) : null}
      </div>
    </li>
  );
}

function InboxPreview({
  text,
  expandLabel,
}: {
  text: string;
  expandLabel: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  if (text.length <= 240 && text.split("\n").length <= 4)
    return <ChatMarkdown text={text} />;
  return (
    <div className="min-w-0 space-y-1">
      {expanded ? null : <p className="sr-only">{text.slice(0, 160)}…</p>}
      <div
        id={id}
        inert={!expanded}
        aria-hidden={!expanded}
        className={expanded ? undefined : "max-h-24 overflow-hidden"}
      >
        <ChatMarkdown text={text} />
      </div>
      <Button
        type="button"
        variant="link"
        size="xs"
        className="px-0 pointer-coarse:min-h-11"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={() => {
          setExpanded((value) => !value);
        }}
      >
        {expanded ? <Trans>Show less</Trans> : expandLabel}
      </Button>
    </div>
  );
}
