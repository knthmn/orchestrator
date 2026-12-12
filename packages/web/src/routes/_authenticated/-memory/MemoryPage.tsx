import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Page, PageHeader } from "@/components/page/Page";
import { ScopeLink } from "@/components/scope/ScopeLink";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import { ScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  MEMORY_LIST_LIMIT,
  MemoryCategory,
  type MemoryEntryDto,
  type MemorySort,
  type MemoryWriterDto,
} from "@/definitions/memory.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { useCategoryLabels } from "@/hooks/useCategoryLabels";
import { client, orpc } from "@/lib/orpc";

import { MemoryEntryDialog } from "./MemoryEntryDialog";
import { useMemoryDelete } from "./useMemoryDelete";

type MemorySearch = {
  query: string;
  category: MemoryCategory | undefined;
  scope: string | undefined;
  sort?: MemorySort;
};

export function MemoryPage({
  query,
  category,
  scope,
  sort = "date",
  onSearch,
}: MemorySearch & { onSearch: (search: MemorySearch) => void }) {
  const { t } = useLingui();
  const { categoryName } = useCategoryLabels();
  const [draftQuery, setDraftQuery] = useState(query);
  const [shownQuery, setShownQuery] = useState(query);
  if (query !== shownQuery) {
    setShownQuery(query);
    setDraftQuery(query);
  }
  const [editing, setEditing] = useState<MemoryEntryDto | "new" | undefined>();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const scopeId = scopeList.find((item) => item.slug === scope)?.id;
  const unknownScope =
    scope !== undefined && scopes.isSuccess && scopeId === undefined;
  const listShown = scope === undefined || scopeId !== undefined;
  const input = {
    ...(query.trim() === "" ? {} : { query: query.trim() }),
    ...(category === undefined ? {} : { category }),
    ...(scopeId === undefined ? {} : { scopeId }),
    sort,
  };
  const list = useInfiniteQuery({
    queryKey: orpc.memory.list.key({ input }),
    queryFn: ({ pageParam, signal }) =>
      client.memory.list({ ...input, offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, offset) =>
      last.hasMore ? offset + MEMORY_LIST_LIMIT : undefined,
    enabled: listShown,
  });
  const { deletions, schedule, undo, retry } = useMemoryDelete();
  const entries = (list.data?.pages.flatMap((page) => page.entries) ?? [])
    .filter(
      (entry, index, all) =>
        all.findIndex((item) => item.id === entry.id) === index,
    )
    .filter(
      (entry) =>
        !deletions.some(
          (item) => item.entry.id === entry.id && item.status !== "failed",
        ),
    );
  const filtered =
    query !== "" || category !== undefined || scope !== undefined;
  const change = (next: Partial<MemorySearch>) => {
    onSearch({ query: draftQuery, category, scope, sort, ...next });
  };
  const clear = () => {
    setDraftQuery("");
    onSearch({ query: "", category: undefined, scope: undefined, sort });
  };
  const sentinel = useRef<HTMLDivElement>(null);
  const {
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = list;
  useEffect(() => {
    const node = sentinel.current;
    if (
      !listShown ||
      node === null ||
      !hasNextPage ||
      isFetchingNextPage ||
      isFetchNextPageError ||
      typeof IntersectionObserver === "undefined"
    )
      return;
    const observer = new IntersectionObserver(
      (observed) => {
        if (observed.some((item) => item.isIntersecting))
          void fetchNextPage({ cancelRefetch: false });
      },
      { rootMargin: "200px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [
    listShown,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  ]);

  return (
    <Page>
      <PageHeader
        title={<Trans>Memory</Trans>}
        actions={
          <Button
            disabled={!scopes.isSuccess}
            onClick={() => {
              setEditing("new");
            }}
          >
            <Trans>Add entry</Trans>
          </Button>
        }
      />
      <ListToolbar>
        <ListSearch
          label={t`Search memory`}
          value={draftQuery}
          onChange={(value) => {
            setDraftQuery(value);
            change({ query: value });
          }}
        />
        <ScopePicker
          scopes={scopeList}
          value={scopeId ?? null}
          variant="filter"
          disabled={!scopes.isSuccess}
          onValueChange={(value) => {
            change({
              scope: scopeList.find((item) => item.id === value)?.slug,
            });
          }}
        />
        <SearchableSelect
          label={t`Category`}
          variant="filter"
          value={category ?? null}
          options={MemoryCategory.options.map((item) => ({
            value: item,
            label: categoryName(item),
          }))}
          onValueChange={(value) => {
            change({
              category: MemoryCategory.options.find((item) => item === value),
            });
          }}
        />
        <SearchableSelect
          label={t`Sort`}
          variant="filter"
          value={sort}
          options={[
            { value: "date", label: t`Date` },
            { value: "scope", label: t`Scope` },
          ]}
          onValueChange={(value) => {
            change({ sort: value === "scope" ? "scope" : "date" });
          }}
        />
      </ListToolbar>
      {scopes.isError ? (
        <ErrorState
          message={<Trans>The scopes could not be loaded.</Trans>}
          onRetry={() => {
            void scopes.refetch();
          }}
          isRetrying={scopes.isFetching}
        />
      ) : null}
      {deletions.map((item) =>
        item.status === "pending" ? (
          <div
            key={item.entry.id}
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 border-b py-2 text-sm"
          >
            <span>
              <Trans>Entry deleted</Trans>
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                undo(item.entry.id);
              }}
            >
              <Trans>Undo</Trans>
            </Button>
          </div>
        ) : item.status === "failed" ? (
          <ErrorState
            key={item.entry.id}
            message={<Trans>The entry could not be deleted.</Trans>}
            onRetry={() => {
              void retry(item.entry);
            }}
          />
        ) : null,
      )}
      {unknownScope ? (
        <EmptyState
          title={<Trans>No scope has the slug {scope}.</Trans>}
          action={
            <Button variant="outline" onClick={clear}>
              <Trans>Show all entries</Trans>
            </Button>
          }
        />
      ) : scope !== undefined && scopes.isError ? null : list.isPending ? (
        <SkeletonRows label={t`Loading memory`} />
      ) : list.isError && list.data === undefined ? (
        <ErrorState
          message={<Trans>The memory could not be loaded.</Trans>}
          onRetry={() => {
            void list.refetch();
          }}
          isRetrying={list.isFetching}
        />
      ) : entries.length === 0 ? (
        <EmptyState
          title={
            filtered ? (
              <Trans>No entries match this search.</Trans>
            ) : (
              <Trans>No memory yet</Trans>
            )
          }
          description={
            filtered ? undefined : (
              <Trans>Agents save what they learn here as they work.</Trans>
            )
          }
          action={
            filtered ? (
              <Button variant="outline" onClick={clear}>
                <Trans>Show all entries</Trans>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="divide-y border-y" aria-label={t`Memory entries`}>
          {entries.map((entry) => (
            <li key={entry.id}>
              <MemoryEntry
                entry={entry}
                canEdit={scopes.isSuccess}
                scope={scopeList.find((item) => item.id === entry.scopeId)}
                onEdit={() => {
                  setEditing(entry);
                }}
                onDelete={() => {
                  schedule(entry);
                }}
              />
            </li>
          ))}
        </ul>
      )}
      {list.isFetchNextPageError ? (
        <ErrorState
          message={<Trans>More entries could not be loaded.</Trans>}
          onRetry={() => {
            void list.fetchNextPage();
          }}
          isRetrying={list.isFetchingNextPage}
        />
      ) : list.isError && list.data !== undefined ? (
        <ErrorState
          message={<Trans>The memory could not be refreshed.</Trans>}
          onRetry={() => {
            void list.refetch();
          }}
          isRetrying={list.isFetching}
        />
      ) : null}
      <div ref={sentinel}>
        {!listShown ? null : list.isFetchingNextPage ? (
          <SkeletonRows rows={2} label={t`Loading more entries`} />
        ) : list.hasNextPage && !list.isFetchNextPageError ? (
          <Button
            variant="outline"
            onClick={() => {
              void list.fetchNextPage();
            }}
          >
            <Trans>Load more entries</Trans>
          </Button>
        ) : null}
      </div>
      <p role="status" className="sr-only">
        <Plural
          value={entries.length}
          one="# entry loaded"
          other="# entries loaded"
        />
      </p>
      {editing === undefined ? null : (
        <MemoryEntryDialog
          entry={editing === "new" ? undefined : editing}
          scopes={scopeList}
          defaultScopeId={scopeId}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </Page>
  );
}

function MemoryEntry({
  entry,
  canEdit,
  scope,
  onEdit,
  onDelete,
}: {
  entry: MemoryEntryDto;
  canEdit: boolean;
  scope: ScopeDto | undefined;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useLingui();
  const { categoryName } = useCategoryLabels();
  const contentId = useId();
  return (
    <article
      className="flex items-start justify-between gap-3 py-4"
      aria-labelledby={contentId}
    >
      <div className="min-w-0 flex-1 space-y-3">
        <p id={contentId} className="text-sm break-words whitespace-pre-wrap">
          {entry.content}
        </p>
        <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
          <div className="flex max-w-full min-w-0 gap-1.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">
              <Trans>Scope</Trans>
            </dt>
            <dd className="min-w-0 break-words">
              {scope === undefined ? (
                <Trans>Unavailable</Trans>
              ) : (
                <ScopeLink scope={scope} />
              )}
            </dd>
          </div>
          <div className="flex max-w-full min-w-0 gap-1.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">
              <Trans>Category</Trans>
            </dt>
            <dd className="min-w-0 break-words">
              {categoryName(entry.category)}
            </dd>
          </div>
          <div className="flex max-w-full min-w-0 gap-1.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">
              <Trans>Last author</Trans>
            </dt>
            <dd className="min-w-0 break-words">
              {entry.updatedBy === null ? (
                <Trans>Deleted author</Trans>
              ) : (
                <Writer writer={entry.updatedBy} />
              )}
            </dd>
          </div>
          <div className="flex max-w-full min-w-0 gap-1.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">
              <Trans>Updated</Trans>
            </dt>
            <dd className="min-w-0 break-words">
              <RelativeTime date={entry.updatedAt} />
            </dd>
          </div>
        </dl>
      </div>
      <ActionsMenu label={t`Entry actions`}>
        <DropdownMenuItem disabled={!canEdit} onClick={onEdit}>
          <Trans>Edit entry</Trans>
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDelete}>
          <Trans>Delete entry</Trans>
        </DropdownMenuItem>
      </ActionsMenu>
    </article>
  );
}

function Writer({ writer }: { writer: MemoryWriterDto }) {
  const { t } = useLingui();
  return writer.type === "agent" ? (
    <span>
      <Link
        to="/agents/$agentId"
        params={{ agentId: writer.agentId }}
        className="underline"
      >
        {writer.name}
      </Link>{" "}
      <span className="text-muted-foreground">
        (<Trans>agent</Trans>)
      </span>
    </span>
  ) : (
    <span>
      {writer.name.trim() === "" ? t`Person` : writer.name}{" "}
      <span className="text-muted-foreground">
        (<Trans>person</Trans>)
      </span>
    </span>
  );
}
