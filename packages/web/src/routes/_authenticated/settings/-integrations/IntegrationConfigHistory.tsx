import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { formatExactTime, RelativeTime } from "@/components/ui/relative-time";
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
      <h3 id={headingId} className="text-sm font-medium">
        <CollapsibleTrigger className="group flex min-h-6 cursor-pointer items-center gap-1 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
          <ChevronRightIcon
            className="size-4 group-aria-expanded:rotate-90"
            aria-hidden
          />
          <Trans>Settings changes</Trans>
        </CollapsibleTrigger>
      </h3>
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
  const { t } = useLingui();
  const tableId = useId();
  const pagingRef = useRef<HTMLButtonElement>(null);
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
  const HistoryError = history.data === undefined ? ErrorState : InlineError;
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
        requestAnimationFrame(() => {
          pagingRef.current?.focus();
        });
      }
    });
  };

  return (
    <div className="space-y-1">
      {history.data !== undefined && changes.length === 0 ? (
        <EmptyState title={<Trans>No settings changes recorded.</Trans>} />
      ) : null}
      {history.isPending ? (
        <SkeletonRows variant="prose" label={t`Loading settings changes…`} />
      ) : null}
      {changes.length > 0 ? (
        <HistoryTable id={tableId} headingId={headingId} changes={changes} />
      ) : null}
      {history.isError ? (
        <HistoryError
          message={
            history.isFetchNextPageError ? (
              <Trans>Older settings changes could not be loaded.</Trans>
            ) : history.data === undefined ? (
              <Trans>Settings changes could not be loaded.</Trans>
            ) : (
              <Trans>Settings changes could not be refreshed.</Trans>
            )
          }
          onRetry={loadHistory}
          isRetrying={history.isFetching}
        />
      ) : null}
      {showControl && history.data !== undefined ? (
        <Button
          ref={pagingRef}
          size="sm"
          variant="outline"
          className="pointer-coarse:min-h-11"
          aria-controls={changes.length > 0 ? tableId : undefined}
          aria-disabled={finished || history.isError || undefined}
          isPending={history.isFetching}
          onClick={() => {
            if (!history.isError) loadHistory();
          }}
        >
          {finished ? <Trans>No more changes</Trans> : <Trans>Load more</Trans>}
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
}: {
  id: string;
  headingId: string;
  changes: IntegrationConfigChangeDto[];
}) {
  const { i18n } = useLingui();
  return (
    <Table id={id} aria-labelledby={headingId} className="table-fixed">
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
        {changes.map((change) => (
          <TableRow
            key={change.id}
            className="**:data-[slot=table-cell]:py-1.5 **:data-[slot=table-cell]:wrap-break-word"
          >
            <TableCell className="text-muted-foreground">
              <RelativeTime
                date={change.changedAt}
                className="min-h-6 text-start pointer-coarse:min-h-11"
              />
              <span
                className="hidden text-xs tabular-nums pointer-coarse:block"
                suppressHydrationWarning
              >
                {formatExactTime(i18n.locale, change.changedAt)}
              </span>
            </TableCell>
            <TableCell>
              {change.actor.type === "agent" && change.actor.linkable ? (
                <Link
                  to="/agents/$agentId"
                  params={{ agentId: change.actor.id }}
                  className="underline decoration-muted-foreground underline-offset-2"
                >
                  <AgentNameById agentId={change.actor.id} stacked />
                </Link>
              ) : change.actor.type === "agent" ? (
                <AgentNameById agentId={change.actor.id} stacked />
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
