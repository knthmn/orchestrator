import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useAgentLabels } from "@/components/agent/AgentName";
import { staticCrumb } from "@/components/page/Breadcrumbs";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { MultiAgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import {
  DateRangePicker,
  isDateRangePresetId,
} from "@/components/ui/date-range-picker";
import { MultiScopePicker } from "@/components/ui/scope-picker";
import { MultiSelect } from "@/components/ui/searchable-select";
import {
  MESSAGE_LOG_PAGE_SIZE,
  type MessageSenderKind,
} from "@/definitions/messageLog.defn";
import { client, orpc } from "@/lib/orpc";

import { LogEntry } from "./-messages/LogEntry";
import {
  messageDateRange,
  messageFilters,
  messagesSearch,
  type MessagesSearch,
} from "./-messages/search";

export const Route = createFileRoute("/_authenticated/messages")({
  staticData: { crumbs: staticCrumb(msg`Messages`) },
  component: MessagesPage,
  validateSearch: messagesSearch,
});

type MessagePageParam = {
  before: string;
  from: Date | undefined;
  to: Date | undefined;
};

function MessagesPage() {
  const { t, i18n } = useLingui();
  const labels = useAgentLabels();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const [showArchived, setShowArchived] = useState(false);
  const agentIds = search.agents?.length
    ? search.agents
    : search.agent
      ? [search.agent]
      : [];
  const update = (patch: Partial<MessagesSearch>, replace = false) => {
    void navigate({
      search: (previous) => ({ ...previous, ...patch }),
      replace,
    });
  };
  const searchTooLong = (search.q?.length ?? 0) > 1000;
  const log = useInfiniteQuery({
    queryKey: [...orpc.messages.list.key(), "log", search],
    enabled: !searchTooLong,
    initialPageParam: undefined as MessagePageParam | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const current = messageFilters(search, new Date());
      const range = pageParam === undefined ? current : pageParam;
      const page = await client.messages.list(
        {
          ...current,
          from: range.from,
          to: range.to,
          before: pageParam?.before,
          limit: MESSAGE_LOG_PAGE_SIZE,
        },
        { signal },
      );
      return { ...page, from: range.from, to: range.to };
    },
    getNextPageParam: (page): MessagePageParam | undefined =>
      page.next === null
        ? undefined
        : { before: page.next, from: page.from, to: page.to },
  });
  const entries = log.data?.pages.flatMap((page) => page.entries) ?? [];
  const entryCount = entries.length;
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetching, isError, fetchNextPage } = log;
  useEffect(() => {
    const node = sentinel.current;
    if (
      !node ||
      !hasNextPage ||
      isFetching ||
      isError ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((item) => item.isIntersecting)) {
          observer.disconnect();
          void fetchNextPage();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [hasNextPage, isFetching, isError, fetchNextPage]);
  const filtered =
    agentIds.length > 0 ||
    Boolean(
      search.scope?.length ||
      search.sender?.length ||
      search.q ||
      messageDateRange(search),
    );

  return (
    <Page>
      <PageHeader title={<Trans>Messages</Trans>} />
      <ListToolbar>
        <div>
          <ListSearch
            id="messages-search"
            aria-invalid={searchTooLong}
            aria-describedby={
              searchTooLong ? "messages-search-error" : undefined
            }
            label={t`Search messages`}
            value={search.q ?? ""}
            onChange={(q) => {
              update({ q: q || undefined }, true);
            }}
          />
          {searchTooLong ? (
            <p
              id="messages-search-error"
              role="alert"
              className="mt-1 text-xs text-failed"
            >
              <Trans>
                Search must be 1,000 characters or fewer. Shorten the search to
                load messages.
              </Trans>
            </p>
          ) : null}
        </div>
        <MultiAgentPicker
          agents={agents.data?.agents ?? []}
          scopes={scopes.data?.scopes ?? []}
          label={t`Agents`}
          value={agentIds}
          showArchived={showArchived}
          onShowArchivedChange={setShowArchived}
          onValueChange={(value) => {
            update({
              agents: value.length ? value : undefined,
              agent: undefined,
            });
          }}
        />
        <MultiScopePicker
          scopes={scopes.data?.scopes ?? []}
          value={search.scope ?? []}
          onValueChange={(scope) => {
            update({ scope: scope.length ? scope : undefined });
          }}
        />
        <MultiSelect<MessageSenderKind>
          search={false}
          label={t`Sender`}
          value={search.sender ?? []}
          options={[
            { value: "user", label: t`People` },
            { value: "agent", label: t`Agents` },
            { value: "trigger", label: t`Triggers` },
            { value: "external", label: t`Integrations` },
          ]}
          onValueChange={(sender) => {
            update({ sender: sender.length ? sender : undefined });
          }}
        />
        <DateRangePicker
          label={t`Date`}
          value={messageDateRange(search)}
          presets={[
            { id: "last-hour", label: t`Last hour` },
            { id: "today", label: t`Today` },
            { id: "last-24-hours", label: t`Last 24 hours` },
            { id: "last-7-days", label: t`Last 7 days` },
          ]}
          onValueChange={(range) => {
            update({
              period:
                range?.kind === "preset" && isDateRangePresetId(range.id)
                  ? range.id
                  : undefined,
              from:
                range?.kind === "range" ? range.from.toISOString() : undefined,
              to: range?.kind === "range" ? range.to.toISOString() : undefined,
            });
          }}
        />
      </ListToolbar>
      {agents.isError || scopes.isError ? (
        <ErrorState
          variant={
            agents.data !== undefined && scopes.data !== undefined
              ? "inline"
              : "section"
          }
          message={<Trans>The filters could not be loaded.</Trans>}
          onRetry={() => {
            void agents.refetch();
            void scopes.refetch();
          }}
        />
      ) : null}
      {!searchTooLong &&
      log.isError &&
      log.data !== undefined &&
      !log.isFetchNextPageError ? (
        <InlineError
          message={<Trans>The messages could not be refreshed.</Trans>}
          onRetry={() => {
            void log.refetch();
          }}
          isRetrying={log.isFetching}
        />
      ) : null}
      {searchTooLong ? null : log.isError && !log.data ? (
        <ErrorState
          message={<Trans>The messages could not be loaded.</Trans>}
          onRetry={() => {
            void log.refetch();
          }}
          isRetrying={log.isFetching}
        />
      ) : log.isPending ? (
        <SkeletonRows label={t`Loading messages`} />
      ) : entries.length === 0 ? (
        <EmptyState
          title={
            filtered ? (
              <Trans>No messages match these filters.</Trans>
            ) : (
              <Trans>No messages yet.</Trans>
            )
          }
          action={
            filtered ? (
              <Button
                variant="ghost"
                onClick={() => {
                  void navigate({ search: {} });
                }}
              >
                <Trans>Clear filters</Trans>
              </Button>
            ) : (
              <Link to="/agents" className="text-sm underline">
                <Trans>Choose an agent to write to</Trans>
              </Link>
            )
          }
        />
      ) : (
        <ol aria-label={t`Message log`} className="divide-y">
          {entries.map((entry, index) => {
            const newDate =
              index === 0 ||
              entry.time.toDateString() !==
                entries[index - 1]?.time.toDateString();
            return (
              <li key={entry.id}>
                {newDate ? (
                  <h2 className="pt-6 pb-2 text-xs font-medium text-muted-foreground">
                    {new Intl.DateTimeFormat(i18n.locale, {
                      dateStyle: "long",
                    }).format(entry.time)}
                  </h2>
                ) : null}
                <LogEntry entry={entry} labels={labels} />
              </li>
            );
          })}
        </ol>
      )}
      {log.isFetchNextPageError ? (
        <InlineError
          message={<Trans>Older messages could not be loaded.</Trans>}
          onRetry={() => {
            void log.fetchNextPage();
          }}
          isRetrying={log.isFetchingNextPage}
        />
      ) : null}
      <div ref={sentinel}>
        {log.hasNextPage && !log.isFetchNextPageError ? (
          <Button
            variant="ghost"
            isPending={log.isFetchingNextPage}
            onClick={() => {
              void log.fetchNextPage();
            }}
          >
            <Trans>Load older messages</Trans>
          </Button>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {log.isFetchingNextPage
          ? t`Loading older messages`
          : t`${entryCount} messages loaded`}
      </p>
    </Page>
  );
}
