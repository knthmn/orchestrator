import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type SubmitEvent, useId, useRef, useState } from "react";

import { useAttention } from "@/components/agent-attention/useAttention";
import { ChatMarkdown } from "@/components/agent-chat/ChatMarkdown";
import { Page, PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { FilterSelect } from "@/components/ui/option-select";
import { Textarea } from "@/components/ui/textarea";
import type { AttentionEntryDto } from "@/definitions/attention.defn";
import { orpc } from "@/lib/orpc";
import { isWithin, scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

export function InboxPage({
  scope,
  onScopeChange,
}: {
  scope: string | undefined;
  onScopeChange: (scope: string | undefined) => void;
}) {
  const { t } = useLingui();
  const scopeFieldId = useId();
  const attention = useAttention();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const scopeId =
    scope === undefined
      ? undefined
      : scopeList.find((item) => item.slug === scope)?.id;
  const unknownScope =
    scope !== undefined && scopes.isSuccess && scopeId === undefined;
  const listShown = scope === undefined || scopeId !== undefined;
  const scopeNames = new Map(scopeList.map((item) => [item.id, item.name]));
  const entries = (attention.data?.entries ?? []).filter(
    (entry) =>
      scopeId === undefined || isWithin(scopeList, entry.scopeId, scopeId),
  );

  return (
    <Page>
      <PageHeader title={<Trans>Inbox</Trans>} />
      <p className="text-sm text-muted-foreground">
        <Trans>
          Agents that are blocked and need a person. An agent clears its status
          once it can continue; a reply does not clear it.
        </Trans>
      </p>
      <div className="space-y-1">
        <Label htmlFor={scopeFieldId}>
          <Trans>Scope</Trans>
        </Label>
        <FilterSelect
          id={scopeFieldId}
          className="w-auto min-w-40"
          value={scopeId === undefined && !unknownScope ? undefined : scope}
          allLabel={t`All scopes`}
          options={[
            ...scopeTree(scopeList).map((node) => ({
              value: node.scope.slug,
              label: scopeOptionLabel(node),
            })),
            ...(unknownScope
              ? [{ value: scope, label: t`Unknown scope ${scope}` }]
              : []),
          ]}
          onValueChange={onScopeChange}
        />
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {attention.isSuccess && listShown ? (
          <Plural
            value={entries.length}
            _0="No agent needs attention."
            one="# agent needs attention"
            other="# agents need attention"
          />
        ) : null}
      </p>
      {unknownScope ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            There is no scope {scope}. Choose a scope or show all scopes.
          </Trans>
        </p>
      ) : null}
      {attention.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The inbox could not be loaded. Reload the page.</Trans>
        </p>
      ) : null}
      <ul className="divide-y rounded-md border empty:hidden">
        {(listShown ? entries : []).map((entry) => (
          <AttentionRow
            key={entry.agentId}
            entry={entry}
            scopeName={scopeNames.get(entry.scopeId) ?? ""}
          />
        ))}
      </ul>
    </Page>
  );
}

function AttentionRow({
  entry,
  scopeName,
}: {
  entry: AttentionEntryDto;
  scopeName: string;
}) {
  const { t, i18n } = useLingui();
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
        queryClient.invalidateQueries({
          queryKey: orpc.desks.attention.key(),
        }),
    }),
  );
  const format = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const agentName = entry.agentName;
  const agentSlug = entry.agentSlug;
  const since = format.format(entry.since);
  const repliedBy = entry.lastReply?.name ?? "";
  const repliedAt =
    entry.lastReply === null ? "" : format.format(entry.lastReply.at);
  const archived =
    reply.error !== null &&
    isDefinedError(reply.error) &&
    reply.error.code === "AGENT_ARCHIVED";
  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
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
      requestId: crypto.randomUUID(),
    });
  };
  return (
    <li
      aria-label={t`${agentName} needs attention`}
      className="space-y-2 px-4 py-3"
    >
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span className="font-medium">
          <Trans>
            {agentName} (@{agentSlug})
          </Trans>
        </span>
        <span className="text-xs text-muted-foreground">{scopeName}</span>
        <Link
          to="/agents/$agentId"
          params={{ agentId: entry.agentId }}
          className="ms-auto text-xs underline"
        >
          <Trans>Open the desk of {agentName}</Trans>
        </Link>
      </p>
      <div className="max-w-full rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm sm:max-w-[80%] dark:border-amber-700 dark:bg-amber-950/30">
        <p className="mb-1 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">
            <Trans>Needs attention</Trans>
          </span>
          <span>
            <Trans>Since {since}</Trans>
          </span>
          {entry.lastReply === null ? null : (
            <span>
              <Trans>
                {repliedBy} replied {repliedAt}
              </Trans>
            </span>
          )}
        </p>
        <ChatMarkdown text={entry.reason} />
        <form onSubmit={onSubmit} className="mt-3 space-y-1">
          <label
            htmlFor={replyId}
            className="block text-xs font-medium text-foreground"
          >
            <Trans>Reply on the desk of {agentName}</Trans>
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Textarea
              ref={replyBox}
              id={replyId}
              aria-invalid={emptyHint || undefined}
              aria-describedby={emptyHint ? replyStatusId : undefined}
              rows={1}
              value={draft}
              className="min-h-9 flex-1 bg-background"
              onChange={(event) => {
                setDraft(event.target.value);
                setSent(false);
                setEmptyHint(false);
              }}
            />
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
        <p
          id={replyStatusId}
          role="status"
          className="mt-1 text-xs empty:hidden"
        >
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
          <p role="alert" className="mt-1 text-xs text-destructive">
            {archived ? (
              <Trans>This agent is archived.</Trans>
            ) : (
              <Trans>The reply was not sent. Try again.</Trans>
            )}
          </p>
        ) : null}
      </div>
    </li>
  );
}
