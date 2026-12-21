import { Trans, useLingui } from "@lingui/react/macro";
import { Link, type LinkProps } from "@tanstack/react-router";
import { cn } from "cn";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  RotateCwIcon,
} from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { type ListSort, pageCount } from "./listSearch";

export interface DataColumn<Row, Key extends string> {
  id: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  sortKey?: Key;
  align?: "start" | "end";
  keepOnMobile?: boolean;
  visibleFrom?: "lg" | "xl";
  className?: string;
}

function columnVisibility(column: {
  keepOnMobile?: boolean;
  visibleFrom?: "lg" | "xl";
}) {
  if (column.keepOnMobile === true) return undefined;
  if (column.visibleFrom === "xl") return "@max-[60rem]:hidden";
  if (column.visibleFrom === "lg") return "@max-[44rem]:hidden";
  return "@max-[32rem]:hidden";
}

export function DataTable<Row, Key extends string>({
  caption,
  columns,
  rows,
  getRowId,
  sort,
  onSort,
  focusRef,
}: {
  caption: string;
  columns: readonly DataColumn<Row, Key>[];
  rows: readonly Row[];
  getRowId: (row: Row) => string;
  sort?: ListSort<Key> | undefined;
  onSort?: (key: Key) => void;
  focusRef?: RefObject<HTMLTableElement | null>;
}) {
  return (
    <Table
      ref={focusRef}
      tabIndex={-1}
      className="table-fixed outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <caption className="sr-only">{caption}</caption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {columns.map((column) => (
            <TableHead
              key={column.id}
              aria-sort={
                column.sortKey !== undefined && sort?.key === column.sortKey
                  ? sort.direction === "asc"
                    ? "ascending"
                    : "descending"
                  : undefined
              }
              className={cn(
                column.align === "end" && "text-end",
                columnVisibility(column),
                column.className,
              )}
            >
              {column.sortKey === undefined || onSort === undefined ? (
                column.header
              ) : (
                <SortButton
                  label={column.header}
                  direction={
                    sort?.key === column.sortKey ? sort.direction : undefined
                  }
                  align={column.align}
                  onClick={() => {
                    if (column.sortKey !== undefined) onSort(column.sortKey);
                  }}
                />
              )}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={getRowId(row)}>
            {columns.map((column) => (
              <TableCell
                key={column.id}
                className={cn(
                  column.align === "end" && "text-end",
                  columnVisibility(column),
                  column.className,
                )}
              >
                {column.cell(row)}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function SortButton({
  label,
  direction,
  align,
  onClick,
}: {
  label: ReactNode;
  direction: "asc" | "desc" | undefined;
  align: "start" | "end" | undefined;
  onClick: () => void;
}) {
  const Icon = direction === "desc" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "-mx-1 inline-flex h-7 items-center gap-1 rounded-sm px-1 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11",
        direction !== undefined && "text-foreground",
        align === "end" && "flex-row-reverse",
      )}
    >
      {label}
      <Icon
        aria-hidden
        className={cn("size-3", direction === undefined && "invisible")}
      />
    </button>
  );
}

export function PrimaryCell({
  name,
  secondary,
  link,
  leading,
}: {
  name: ReactNode;
  secondary?: ReactNode;
  link?: LinkProps & { "aria-label"?: string };
  leading?: ReactNode;
}) {
  const content = (
    <>
      {leading}
      <span className="min-w-0">
        <span
          className="block truncate font-medium"
          title={typeof name === "string" ? name : undefined}
        >
          {name}
        </span>
        {secondary === undefined ? null : (
          <span
            className="block truncate text-xs text-muted-foreground"
            title={typeof secondary === "string" ? secondary : undefined}
          >
            {secondary}
          </span>
        )}
      </span>
    </>
  );
  return link === undefined ? (
    <div className="flex w-full min-w-0 items-center gap-3">{content}</div>
  ) : (
    <Link
      {...link}
      className="flex w-full min-w-0 items-center gap-3 rounded-sm outline-none hover:underline hover:decoration-input hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
    >
      {content}
    </Link>
  );
}

export function TableFooter({
  page,
  pageSize,
  total,
  onPage,
  stale,
  onResort,
  tableRef,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  stale?: boolean;
  onResort?: () => void;
  tableRef?: RefObject<HTMLTableElement | null>;
}) {
  const { t } = useLingui();
  const pages = pageCount(total, pageSize);
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground tabular-nums">
      <div className="flex items-center gap-2">
        <span className="whitespace-nowrap" aria-live="polite">
          <Trans>
            {first}–{last} of {total}
          </Trans>
        </span>
        {stale === true && onResort !== undefined ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  className="pointer-coarse:h-11"
                  onClick={() => {
                    tableRef?.current?.focus();
                    onResort();
                  }}
                />
              }
            >
              <RotateCwIcon aria-hidden />
              <Trans>Re-sort</Trans>
            </TooltipTrigger>
            <TooltipContent>
              <Trans>Row order is out of date with the latest values</Trans>
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      {pages <= 1 ? null : (
        <nav aria-label={t`Pages`} className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={t`Previous page`}
            aria-disabled={page <= 1}
            onClick={() => {
              if (page > 1) onPage(page - 1);
            }}
          >
            <ChevronLeftIcon aria-hidden className="rtl:rotate-180" />
          </Button>
          <span className="px-2 sm:hidden" aria-current="page">
            <Trans>
              {page} of {pages}
            </Trans>
          </span>
          {pageNumbers(page, pages).map((item, index) =>
            item === "gap" ? (
              <span
                key={`gap-${String(index)}`}
                aria-hidden
                className="hidden px-1 sm:inline"
              >
                …
              </span>
            ) : (
              <Button
                key={item}
                variant={item === page ? "secondary" : "ghost"}
                size="icon-sm"
                className="hidden sm:inline-flex pointer-coarse:size-11"
                aria-label={t`Page ${item}`}
                aria-current={item === page ? "page" : undefined}
                onClick={() => {
                  onPage(item);
                }}
              >
                {item}
              </Button>
            ),
          )}
          <Button
            variant="outline"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={t`Next page`}
            aria-disabled={page >= pages}
            onClick={() => {
              if (page < pages) onPage(page + 1);
            }}
          >
            <ChevronRightIcon aria-hidden className="rtl:rotate-180" />
          </Button>
        </nav>
      )}
    </div>
  );
}

export function pageNumbers(page: number, pages: number): (number | "gap")[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const wanted = new Set([1, pages, page - 1, page, page + 1]);
  const result: (number | "gap")[] = [];
  let previous = 0;
  for (let n = 1; n <= pages; n++) {
    if (!wanted.has(n)) continue;
    if (n - previous > 1) result.push("gap");
    result.push(n);
    previous = n;
  }
  return result;
}
