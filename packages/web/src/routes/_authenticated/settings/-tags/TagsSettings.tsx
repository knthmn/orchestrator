import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  type DataColumn,
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import {
  clampPage,
  type ListSort,
  nextListSort,
  readListSort,
  writeListSort,
} from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { useStableOrder } from "@/components/page/useStableOrder";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { AgentTagCountDto } from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";

import { TagDialog, type TagAction } from "./TagDialog";

const route = getRouteApi("/_authenticated/settings/tags");
const pageSize = 25;
const defaultSort: ListSort<"tag" | "count"> = { key: "tag", direction: "asc" };
const getId = (row: AgentTagCountDto) => row.tag;

export function TagsSettings() {
  const { t, i18n } = useLingui();
  const tags = useQuery(orpc.agents.listTags.queryOptions());
  const client = useQueryClient();
  const [action, setAction] = useState<TagAction>();
  const [notice, setNotice] = useState("");
  const table = useRef<HTMLTableElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchId = useId();
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const update = (changes: Partial<typeof search>, replace = false) => {
    void navigate({ search: { ...search, ...changes }, replace });
  };
  const sort = readListSort(search) ?? defaultSort;
  const query = (search.q ?? "").trim().toLowerCase();
  const filtered = (tags.data ?? []).filter(({ tag }) => tag.includes(query));
  const ordered = useStableOrder({
    rows: filtered,
    getId,
    sort: (rows) =>
      rows.toSorted((a, b) => {
        const byName = a.tag.localeCompare(b.tag, i18n.locale);
        const delta = sort.key === "tag" ? byName : a.count - b.count;
        return (sort.direction === "asc" ? delta : -delta) || byName;
      }),
    orderKey: JSON.stringify([query, sort.key, sort.direction, i18n.locale]),
  });
  const page = clampPage(search.page, ordered.rows.length, pageSize);
  const counts = new Intl.NumberFormat(i18n.locale);
  const open = (kind: TagAction["kind"], tag: string) => {
    setNotice("");
    setAction({ kind, tag });
  };
  const close = () => {
    setAction(undefined);
    requestAnimationFrame(() => {
      const target =
        table.current?.querySelector<HTMLElement>(
          `[data-tag-menu="${action?.tag ?? ""}"] button`,
        ) ?? heading.current;
      target?.focus();
    });
  };
  const retry = () => {
    void tags.refetch();
  };
  const columns: DataColumn<AgentTagCountDto, "tag" | "count">[] = [
    {
      id: "tag",
      header: t`Tag`,
      sortKey: "tag",
      keepOnMobile: true,
      cell: ({ tag }) => <PrimaryCell name={tag} />,
    },
    {
      id: "count",
      header: t`Agents`,
      sortKey: "count",
      align: "end",
      className: "w-24",
      keepOnMobile: true,
      cell: ({ tag, count }) => (
        <Link
          to="/agents"
          search={{ tag: [tag], show: "all" }}
          className="inline-flex min-h-6 items-center underline underline-offset-4 pointer-coarse:min-h-11"
          aria-label={t`View agents tagged ${tag}: ${count}`}
        >
          {counts.format(count)}
        </Link>
      ),
    },
    {
      id: "actions",
      header: (
        <span className="sr-only">
          <Trans>Actions</Trans>
        </span>
      ),
      keepOnMobile: true,
      className: "w-16",
      align: "end",
      cell: ({ tag }) => (
        <div data-tag-menu={tag}>
          <ActionsMenu label={t`Actions for ${tag}`}>
            <DropdownMenuItem
              onClick={() => {
                open("rename", tag);
              }}
            >
              <Trans>Rename tag</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onClick={() => {
                open("delete", tag);
              }}
            >
              <Trans>Delete tag</Trans>
            </DropdownMenuItem>
          </ActionsMenu>
        </div>
      ),
    },
  ];
  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title={t`Tags`}
        count={tags.data?.length}
        headingProps={{ ref: heading, tabIndex: -1 }}
      />
      <div className="space-y-4">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ListToolbar>
          <ListSearch
            id={searchId}
            label={t`Search tags`}
            placeholder={t`Search tags`}
            value={search.q ?? ""}
            onChange={(q) => {
              update({ q: q || undefined, page: undefined }, true);
            }}
          />
        </ListToolbar>
        {tags.isError && tags.data !== undefined ? (
          <InlineError
            message={t`Tags could not be refreshed.`}
            onRetry={retry}
            isRetrying={tags.isFetching}
          />
        ) : null}
        {tags.isPending ? (
          <SkeletonRows label={t`Loading tags…`} variant="table" />
        ) : tags.data === undefined ? (
          <ErrorState
            message={t`Tags could not be loaded.`}
            onRetry={retry}
            isRetrying={tags.isFetching}
          />
        ) : ordered.rows.length === 0 ? (
          <EmptyState
            title={query ? t`No matching tags` : t`No tags yet`}
            description={
              query
                ? t`Change the search.`
                : t`Add a tag when you create or edit an agent.`
            }
            action={
              query ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    update({ q: undefined, page: undefined });
                    document.getElementById(searchId)?.focus();
                  }}
                >
                  <Trans>Clear search</Trans>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div>
            <DataTable
              caption={t`Tags`}
              columns={columns}
              rows={ordered.rows.slice((page - 1) * pageSize, page * pageSize)}
              getRowId={getId}
              sort={sort}
              onSort={(key) => {
                update({
                  ...writeListSort(nextListSort(sort, key)),
                  page: undefined,
                });
              }}
              focusRef={table}
            />
            <TableFooter
              page={page}
              pageSize={pageSize}
              total={ordered.rows.length}
              onPage={(next) => {
                update({ page: next });
              }}
              stale={ordered.stale}
              onResort={ordered.resort}
              tableRef={table}
            />
          </div>
        )}
      </div>
      {action ? (
        <TagDialog
          action={action}
          knownTags={tags.data ?? []}
          onClose={close}
          onSaved={async (kind) => {
            await client.invalidateQueries({ queryKey: orpc.agents.key() });
            setNotice(
              kind === "delete"
                ? t`Tag deleted.`
                : kind === "merge"
                  ? t`Tags merged.`
                  : t`Tag renamed.`,
            );
            close();
          }}
        />
      ) : null}
    </div>
  );
}
