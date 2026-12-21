import { Trans } from "@lingui/react/macro";
import type { ReactNode } from "react";

import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import { EmptyState } from "@/components/page/ListStates";
import { ListToolbar, ListSearch } from "@/components/page/ListToolbar";

const PAGE_SIZE = 5;

type ListSearchState = { q?: string | undefined; page?: number | undefined };
export interface ModelListProps {
  search: ListSearchState;
  onSearch: (next: ListSearchState) => void;
}

export function ModelList<T>({
  items,
  search,
  onSearch,
  placeholder,
  matches,
  children,
}: ModelListProps & {
  items: readonly T[];
  placeholder: string;
  matches: (item: T, query: string) => boolean;
  children: (item: T) => ReactNode;
}) {
  const query = search.q?.trim().toLowerCase();
  const filtered = query ? items.filter((item) => matches(item, query)) : items;
  const page = clampPage(search.page, filtered.length, PAGE_SIZE);
  const start = (page - 1) * PAGE_SIZE;
  const searchable = items.length > PAGE_SIZE || Boolean(search.q);
  return (
    <>
      {searchable ? (
        <ListToolbar>
          <ListSearch
            value={search.q ?? ""}
            label={placeholder}
            placeholder={placeholder}
            onChange={(q) => {
              onSearch({ q: q || undefined });
            }}
          />
        </ListToolbar>
      ) : null}
      {filtered.length === 0 ? (
        <EmptyState
          title={<Trans>No matches</Trans>}
          description={<Trans>Try a different search.</Trans>}
        />
      ) : (
        <ul className="divide-y border-b">
          {filtered.slice(start, start + PAGE_SIZE).map(children)}
        </ul>
      )}
      {searchable ? (
        <div className="min-w-0 [&_nav]:flex-wrap">
          <TableFooter
            total={filtered.length}
            page={page}
            pageSize={PAGE_SIZE}
            onPage={(next) => {
              onSearch({ q: search.q, page: next });
            }}
          />
        </div>
      ) : null}
    </>
  );
}
