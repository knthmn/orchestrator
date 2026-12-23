import { Trans, useLingui } from "@lingui/react/macro";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

import { TableFooter } from "./DataTable";
import { EmptyState } from "./ListStates";
import { ListSearch } from "./ListToolbar";

export interface RelatedRecord {
  id: string;
  label: string;
  content?: ReactNode;
  description?: string;
  link?: LinkProps;
  group?: { id: string; label: ReactNode; searchText?: string } | undefined;
}

export function RelatedRecordsSummary({
  title,
  items,
  countLabel,
  summary,
  maxVisible = 2,
}: {
  title: string;
  items: readonly RelatedRecord[];
  countLabel?: ReactNode;
  summary?: ReactNode;
  maxVisible?: number;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const count = items.length;
  const remaining = Math.max(0, count - maxVisible);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {summary === undefined ? (
          <>
            {countLabel === null ? null : (
              <span className="text-muted-foreground">
                {countLabel ??
                  (count === 0 ? (
                    <Trans>None</Trans>
                  ) : (
                    <Trans>{count} total</Trans>
                  ))}
              </span>
            )}
            {items.slice(0, maxVisible).map((item) => (
              <RecordName key={item.id} item={item} compact />
            ))}
          </>
        ) : null}
        {summary === undefined && remaining === 0 ? null : (
          <DialogTrigger
            render={
              <Button
                variant="ghost"
                size="xs"
                className="h-auto min-h-6 max-w-full gap-1 text-start whitespace-normal underline decoration-input underline-offset-4 pointer-coarse:min-h-11"
                aria-label={
                  summary === undefined
                    ? t`${remaining} more: ${title}`
                    : undefined
                }
              />
            }
          >
            {summary ?? <Trans>{remaining} more</Trans>}
            <ChevronRightIcon aria-hidden className="size-3 shrink-0" />
          </DialogTrigger>
        )}
      </div>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {title}
            <span className="ms-2 text-sm font-normal text-muted-foreground tabular-nums">
              {count}
            </span>
          </DialogTitle>
        </DialogHeader>
        <RelatedRecordsList title={title} items={items} />
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            <Trans>Close</Trans>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RelatedRecordsList({
  title,
  items,
}: {
  title: string;
  items: readonly RelatedRecord[];
}) {
  const { t } = useLingui();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = search.trim().toLocaleLowerCase();
  const filtered = items.filter((item) =>
    `${item.label} ${item.description ?? ""} ${item.group?.searchText ?? (typeof item.group?.label === "string" ? item.group.label : "")}`
      .toLocaleLowerCase()
      .includes(query),
  );
  const activePage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / 20)),
  );
  const visible = filtered.slice((activePage - 1) * 20, activePage * 20);
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-4">
      <ListSearch
        value={search}
        onChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        label={t`Search ${title}`}
      />
      <DialogBody>
        {filtered.length === 0 ? (
          <EmptyState title={t`No matching records`} />
        ) : (
          <ul className="divide-y">
            {visible.map((item, index) => (
              <li key={item.id} className="min-w-0 space-y-1 py-3">
                {item.group !== undefined &&
                item.group.id !== visible[index - 1]?.group?.id ? (
                  <h3 className="mb-3 text-xs font-medium text-muted-foreground">
                    {item.group.label}
                  </h3>
                ) : null}
                <RecordName item={item} />
                {item.description === undefined ? null : (
                  <p className="text-xs break-words text-muted-foreground">
                    {item.description}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogBody>
      <TableFooter
        page={activePage}
        pageSize={20}
        total={filtered.length}
        onPage={setPage}
      />
    </div>
  );
}

function RecordName({
  item,
  compact = false,
}: {
  item: RelatedRecord;
  compact?: boolean;
}) {
  const className =
    compact && item.link !== undefined
      ? "block max-w-36 min-w-0 truncate"
      : "block min-w-0 break-words";
  return item.link === undefined ? (
    <span className={className} title={item.label}>
      {item.content ?? item.label}
    </span>
  ) : (
    <Link
      {...item.link}
      className={`${className} rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring`}
      aria-label={item.content === undefined ? undefined : item.label}
      title={item.label}
    >
      {item.content ?? item.label}
    </Link>
  );
}
