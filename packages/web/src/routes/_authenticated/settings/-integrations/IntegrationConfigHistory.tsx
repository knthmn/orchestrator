import { Popover } from "@base-ui/react/popover";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { IntegrationConfigChangeDto } from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

export function IntegrationConfigHistory({
  integrationId,
}: {
  integrationId: string;
}) {
  const headingId = useId();
  return (
    <Collapsible className="space-y-1">
      <h4 id={headingId} className="text-sm font-medium">
        <CollapsibleTrigger className="group flex min-h-6 cursor-pointer items-center gap-1 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
          <ChevronRightIcon
            className="size-4 group-aria-expanded:rotate-90"
            aria-hidden
          />
          <Trans>Settings changes</Trans>
        </CollapsibleTrigger>
      </h4>
      <CollapsibleContent>
        <ConfigHistoryQuery
          integrationId={integrationId}
          headingId={headingId}
        />
      </CollapsibleContent>
    </Collapsible>
  );
}

function ConfigHistoryQuery({
  integrationId,
  headingId,
}: {
  integrationId: string;
  headingId: string;
}) {
  const tableId = useId();
  const history = useInfiniteQuery(
    orpc.integrations.configHistory.infiniteOptions({
      input: (beforeId: string | undefined) => ({
        integrationId,
        ...(beforeId === undefined ? {} : { beforeId }),
      }),
      initialPageParam: undefined,
      getNextPageParam: (page) => page.nextBeforeId ?? undefined,
    }),
  );
  const [addedCount, setAddedCount] = useState<number>();
  const changes = history.data?.pages.flatMap((page) => page.changes) ?? [];
  const pageCount = history.data?.pages.length ?? 0;
  const finished = !history.hasNextPage && !history.isError;
  const showControl = history.hasNextPage || history.isError || pageCount > 1;
  const loadHistory = () => {
    if (finished || history.isFetching) return;
    if (history.isError && !history.isFetchNextPageError) {
      void history.refetch();
      return;
    }
    void history.fetchNextPage().then((result) => {
      if (result.isSuccess) {
        const newRows = result.data.pages
          .slice(pageCount)
          .flatMap((page) => page.changes);
        setAddedCount(newRows.length);
      }
    });
  };

  if (history.isSuccess && changes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>No settings changes recorded.</Trans>
      </p>
    );
  }

  return (
    <div className="space-y-1">
      {history.isPending || changes.length > 0 ? (
        <HistoryTable
          id={tableId}
          headingId={headingId}
          changes={changes}
          now={history.dataUpdatedAt}
          pending={history.isPending}
        />
      ) : null}
      {history.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {history.isFetchNextPageError ? (
            <Trans>Older settings changes could not be loaded.</Trans>
          ) : (
            <Trans>Settings changes could not be loaded.</Trans>
          )}
        </p>
      ) : null}
      {showControl ? (
        <Button
          size="sm"
          variant="outline"
          className="pointer-coarse:min-h-11"
          aria-controls={changes.length > 0 ? tableId : undefined}
          aria-disabled={finished || undefined}
          isPending={history.isFetching}
          onClick={loadHistory}
        >
          {finished ? (
            <Trans>No more changes</Trans>
          ) : history.isError ? (
            <Trans>Retry</Trans>
          ) : (
            <Trans>Load more</Trans>
          )}
        </Button>
      ) : null}
      <p role="status" className="sr-only">
        {addedCount === undefined ? null : (
          <>
            <Plural
              value={addedCount}
              one="# more settings change loaded."
              other="# more settings changes loaded."
            />{" "}
            <Plural
              value={changes.length}
              one="# change shown."
              other="# changes shown."
            />
          </>
        )}
      </p>
    </div>
  );
}

function HistoryTable({
  id,
  headingId,
  changes,
  now,
  pending,
}: {
  id: string;
  headingId: string;
  changes: IntegrationConfigChangeDto[];
  now: number;
  pending: boolean;
}) {
  return (
    <Table
      id={id}
      aria-labelledby={headingId}
      aria-busy={pending}
      className="table-fixed"
    >
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="w-[23%] sm:w-[17%]">
            <Trans>When</Trans>
          </TableHead>
          <TableHead scope="col" className="w-[30%] whitespace-normal">
            <Trans>Changed by</Trans>
          </TableHead>
          <TableHead
            scope="col"
            className="hidden w-[23%] whitespace-normal sm:table-cell"
          >
            <Trans>Setting</Trans>
          </TableHead>
          <TableHead scope="col">
            <Trans>Change</Trans>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {pending ? (
          <TableRow>
            <TableCell colSpan={4}>
              <span className="sr-only" role="status">
                <Trans>Loading settings changes…</Trans>
              </span>
              <span
                aria-hidden
                className="block h-3 w-2/3 rounded-sm bg-muted motion-safe:animate-pulse"
              />
            </TableCell>
          </TableRow>
        ) : null}
        {changes.map((change) => (
          <TableRow
            key={change.id}
            className="**:data-[slot=table-cell]:py-1.5 **:data-[slot=table-cell]:wrap-break-word"
          >
            <TableCell className="text-muted-foreground">
              <ChangeTime changedAt={change.changedAt} now={now} />
            </TableCell>
            <TableCell>
              {change.actor.type === "agent" && change.actor.linkable ? (
                <Link
                  to="/agents/$agentId"
                  params={{ agentId: change.actor.id }}
                  className="underline decoration-muted-foreground underline-offset-2"
                >
                  {change.actor.name}
                </Link>
              ) : (
                change.actor.name
              )}
            </TableCell>
            <TableCell className="hidden sm:table-cell">
              {change.label}
            </TableCell>
            <TableCell>
              <p className="text-xs text-muted-foreground sm:hidden">
                {change.label}
              </p>
              <ChangeSummary change={change} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ChangeTime({ changedAt, now }: { changedAt: Date; now: number }) {
  const { i18n } = useLingui();
  const exact = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "long",
  }).format(changedAt);
  const relative = formatRelative(i18n.locale, changedAt.getTime() - now);
  return (
    <Popover.Root>
      <Popover.Trigger
        openOnHover
        className="min-h-6 rounded-sm text-start underline decoration-dotted underline-offset-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11"
      >
        <time dateTime={changedAt.toISOString()}>
          <span suppressHydrationWarning>{relative}</span>
          <span
            className="sr-only"
            suppressHydrationWarning
          >{` (${exact})`}</span>
        </time>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} className="z-50">
          <Popover.Popup className="max-w-xs rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-sm">
            <Popover.Title>{exact}</Popover.Title>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function formatRelative(locale: string, deltaMs: number) {
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "short",
  });
  const abs = Math.abs(deltaMs);
  if (abs < 60_000) return format.format(0, "second");
  if (abs < 3_600_000)
    return format.format(Math.trunc(deltaMs / 60_000), "minute");
  if (abs < 86_400_000)
    return format.format(Math.trunc(deltaMs / 3_600_000), "hour");
  if (abs < 2_592_000_000)
    return format.format(Math.trunc(deltaMs / 86_400_000), "day");
  if (abs < 31_536_000_000)
    return format.format(Math.trunc(deltaMs / 2_592_000_000), "month");
  return format.format(Math.trunc(deltaMs / 31_536_000_000), "year");
}

function ChangeSummary({ change }: { change: IntegrationConfigChangeDto }) {
  const { i18n } = useLingui();
  const { added, removed, relabelled, reordered } = compareEntries(change);
  if (reordered) {
    const order = new Intl.ListFormat(i18n.locale).format(
      change.after.map((row) => entryLabel(row, change.columns)),
    );
    return <Trans>Reordered entries: {order}</Trans>;
  }
  if (added.length === 0 && removed.length === 0 && relabelled.length === 0) {
    return <Trans>Updated entries</Trans>;
  }
  return (
    <ul className="space-y-0.5">
      {added.map(({ index, label }) => (
        <li key={`added-${index}`}>
          <Trans>Added {label}</Trans>
        </li>
      ))}
      {relabelled.map(({ index, before, after }) => (
        <li key={`relabelled-${index}`}>
          <Trans>
            Renamed {before} to {after}
          </Trans>
        </li>
      ))}
      {removed.map(({ index, label }) => (
        <li key={`removed-${index}`} className="text-muted-foreground">
          <Trans>Removed {label}</Trans>
        </li>
      ))}
    </ul>
  );
}

type ConfigEntry = IntegrationConfigChangeDto["before"][number];

function entryLabel(row: ConfigEntry, columns: string[]) {
  return columns.map((column) => row.labels[column] ?? "").join(" / ");
}

function compareEntries({
  before,
  after,
  columns,
}: IntegrationConfigChangeDto) {
  const toEntries = (rows: ConfigEntry[]) =>
    rows.map((row, index) => ({
      index,
      label: entryLabel(row, columns),
      valuesKey: JSON.stringify(columns.map((column) => row.values[column])),
      labelsKey: JSON.stringify(columns.map((column) => row.labels[column])),
    }));
  const previous = toEntries(before);
  const current = toEntries(after);
  const added = [...current];
  const removed = previous.filter((entry) => {
    const match = added.findIndex(
      (item) =>
        item.valuesKey === entry.valuesKey &&
        item.labelsKey === entry.labelsKey,
    );
    if (match === -1) return true;
    added.splice(match, 1);
    return false;
  });
  const reordered =
    removed.length === 0 &&
    added.length === 0 &&
    current.some(
      (entry, index) =>
        entry.valuesKey !== previous[index]?.valuesKey ||
        entry.labelsKey !== previous[index]?.labelsKey,
    );
  const relabelled = removed.flatMap((entry) => {
    const match = added.findIndex((item) => item.valuesKey === entry.valuesKey);
    const next = added[match];
    if (next === undefined) return [];
    added.splice(match, 1);
    return [{ index: entry.index, before: entry.label, after: next.label }];
  });
  const relabelledIndices = new Set(relabelled.map(({ index }) => index));
  return {
    added,
    removed: removed.filter(({ index }) => !relabelledIndices.has(index)),
    relabelled,
    reordered,
  };
}
