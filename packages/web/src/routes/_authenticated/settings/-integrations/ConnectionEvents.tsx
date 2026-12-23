import { Trans, useLingui } from "@lingui/react/macro";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import * as z from "zod";

import { TableFooter } from "@/components/page/DataTable";
import {
  clampPage,
  type ListSort,
  listSearchSchema,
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
import { Section } from "@/components/page/Section";
import { useStableOrder } from "@/components/page/useStableOrder";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  MultiSelect,
  SearchableSelect,
} from "@/components/ui/searchable-select";
import type { IntegrationDto } from "@/definitions/integration.defn";
import {
  INTEGRATION_EVENT_SORT_KEYS,
  INTEGRATION_EVENTS_PAGE_SIZE,
  type IntegrationEventDto,
  IntegrationEventOutcome,
} from "@/definitions/integrationEvent.defn";
import { orpc } from "@/lib/orpc";

import { EventDialog, EVENTS_REFRESH_MS } from "./EventDialog";
import { type EventSortKey, EventTable } from "./EventTable";
import { useEventLabels } from "./useEventLabels";

const NO_EVENTS: IntegrationEventDto[] = [];
const getId = (event: IntegrationEventDto) => event.id;
const keepOrder = (rows: readonly IntegrationEventDto[]) => rows;

export const eventSearchSchema = listSearchSchema(
  INTEGRATION_EVENT_SORT_KEYS,
).extend({
  outcome: z.array(IntegrationEventOutcome).optional().catch(undefined),
});
export type EventSearch = z.infer<typeof eventSearchSchema>;

export function ConnectionEvents({
  integration,
  search,
  onSearch,
}: {
  integration: IntegrationDto;
  search: EventSearch;
  onSearch: (search: EventSearch) => void;
}) {
  const { t } = useLingui();
  const labels = useEventLabels();
  const [opened, setOpened] = useState<IntegrationEventDto>();
  const q = search.q ?? "";
  const outcomes = search.outcome ?? [];
  const sort = readListSort(search) ?? {
    key: "time" as const,
    direction: "desc" as const,
  };
  const page = search.page ?? 1;
  const events = useQuery({
    ...orpc.integrations.events.queryOptions({
      input: {
        integrationId: integration.id,
        page,
        search: q.trim().slice(0, 200),
        outcomes,
        sort: sort.key,
        direction: sort.direction,
      },
    }),
    placeholderData: keepPreviousData,
    refetchInterval: EVENTS_REFRESH_MS,
  });
  const data = events.data;
  const tableRef = useRef<HTMLTableElement>(null);
  const ordered = useStableOrder({
    rows: data?.events ?? NO_EVENTS,
    getId,
    sort: keepOrder,
    orderKey: JSON.stringify([
      page,
      q,
      outcomes,
      sort,
      events.isPlaceholderData,
    ]),
  });
  const lastPage =
    data === undefined || events.isPlaceholderData
      ? page
      : clampPage(page, data.total, INTEGRATION_EVENTS_PAGE_SIZE);
  const correctPage = useEffectEvent((next: number) => {
    onSearch({ ...search, page: next === 1 ? undefined : next });
  });
  useEffect(() => {
    if (lastPage !== page) correctPage(lastPage);
  }, [lastPage, page]);
  if (data === undefined)
    return events.isError ? (
      <ErrorState
        message={t`The events could not be loaded.`}
        onRetry={() => void events.refetch()}
        isRetrying={events.isFetching}
      />
    ) : (
      <SkeletonRows label={t`Loading events`} rows={5} />
    );
  const filtered = q.trim() !== "" || outcomes.length > 0;
  const gmail = integration.account !== null;
  const service = integration.kindName;
  const sorts: (ListSort<EventSortKey> & { label: string })[] = [
    { key: "time", direction: "desc", label: t`Newest first` },
    { key: "time", direction: "asc", label: t`Oldest first` },
    { key: "sender", direction: "asc", label: t`Sender, A to Z` },
    { key: "sender", direction: "desc", label: t`Sender, Z to A` },
    ...(gmail
      ? []
      : [
          {
            key: "object" as const,
            direction: "asc" as const,
            label: t`Object, A to Z`,
          },
          {
            key: "object" as const,
            direction: "desc" as const,
            label: t`Object, Z to A`,
          },
        ]),
    { key: "outcome", direction: "asc", label: t`Outcome, A to Z` },
    { key: "outcome", direction: "desc", label: t`Outcome, Z to A` },
  ];
  const gap = integration.account?.inbound?.gap ?? null;
  const refusal = data.lastRefusal;
  const refusedBecause =
    refusal === null ? "" : labels.refusals[refusal.reason];
  return (
    <div className="@container space-y-3">
      <div className="max-w-prose space-y-1 text-sm text-muted-foreground empty:hidden">
        {refusal === null ? null : (
          <p>
            <Trans>
              An event was refused <RelativeTime date={refusal.at} /> because{" "}
              {refusedBecause}. Refused events are not listed.
            </Trans>
          </p>
        )}
        {gap === null ? null : (
          <p>
            <Trans>
              Mail received from <RelativeTime date={gap.from} /> to{" "}
              <RelativeTime date={gap.to} /> was missed and is not listed.
            </Trans>
          </p>
        )}
        {!gmail ? null : data.recordedSince === null ? (
          <p>
            <Trans>Mail that woke nobody is listed for 30 days.</Trans>
          </p>
        ) : (
          <p>
            <Trans>
              Mail that woke nobody is recorded since{" "}
              <RelativeTime date={data.recordedSince} />, for 30 days.
            </Trans>
          </p>
        )}
      </div>
      <ListToolbar>
        <ListSearch
          label={t`Search events`}
          placeholder={gmail ? t`Search sender` : t`Search sender or object`}
          value={q}
          onChange={(value) => {
            onSearch({ ...search, q: value || undefined, page: undefined });
          }}
        />
        <MultiSelect
          label={t`Outcome`}
          search={false}
          options={IntegrationEventOutcome.options.map((value) => ({
            value,
            label: labels.outcomes[value],
          }))}
          value={outcomes}
          onValueChange={(value) => {
            onSearch({
              ...search,
              outcome: value.length === 0 ? undefined : value,
              page: undefined,
            });
          }}
        />
        <div className="@min-[44rem]:hidden">
          <SearchableSelect
            required
            search={false}
            variant="filter"
            label={t`Sort by`}
            options={sorts.map(({ key, direction, label }) => ({
              value: `${key} ${direction}`,
              label,
            }))}
            value={`${sort.key} ${sort.direction}`}
            onValueChange={(value) => {
              const next = sorts.find(
                ({ key, direction }) => `${key} ${direction}` === value,
              );
              if (next === undefined) return;
              onSearch({
                ...search,
                ...writeListSort({ key: next.key, direction: next.direction }),
                page: undefined,
              });
            }}
          />
        </div>
      </ListToolbar>
      {events.isError ? (
        <InlineError
          message={t`The events could not be refreshed.`}
          onRetry={() => void events.refetch()}
          isRetrying={events.isFetching}
        />
      ) : null}
      {data.total === 0 ? (
        filtered ? (
          <EmptyState
            title={<Trans>No matching events.</Trans>}
            description={<Trans>Change the search or outcome filter.</Trans>}
          />
        ) : (
          <EmptyState
            title={<Trans>No events.</Trans>}
            description={
              gmail ? (
                <Trans>New mail appears here when inbound mail is on.</Trans>
              ) : (
                <Trans>Events appear here when {service} sends them.</Trans>
              )
            }
          />
        )
      ) : (
        <EventTable
          integration={integration}
          events={ordered.rows}
          tableRef={tableRef}
          sort={sort}
          onSort={(key) => {
            const reset =
              key !== "time" && sort.key === key && sort.direction === "desc";
            onSearch({
              ...search,
              ...(reset
                ? { sort: undefined, dir: undefined }
                : writeListSort(nextListSort(sort, key))),
              page: undefined,
            });
          }}
          onOpen={setOpened}
        />
      )}
      {outcomes.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          <Trans>
            Ignored events are hidden. Select Ignored under Outcome to include
            them.
          </Trans>
        </p>
      ) : null}
      {data.total === 0 ? null : (
        <TableFooter
          page={lastPage}
          pageSize={INTEGRATION_EVENTS_PAGE_SIZE}
          total={data.total}
          stale={ordered.stale}
          onResort={ordered.resort}
          tableRef={tableRef}
          onPage={(next) => {
            onSearch({ ...search, page: next === 1 ? undefined : next });
          }}
        />
      )}
      {opened === undefined ? null : (
        <EventDialog
          integration={integration}
          event={opened}
          onClose={() => {
            setOpened(undefined);
          }}
        />
      )}
    </div>
  );
}

export function LatestEvent({
  integration,
  allEvents,
}: {
  integration: IntegrationDto;
  allEvents: ReactNode;
}) {
  const { t } = useLingui();
  const [opened, setOpened] = useState<IntegrationEventDto>();
  const events = useQuery({
    ...orpc.integrations.latestEvent.queryOptions({
      input: { integrationId: integration.id },
    }),
    refetchInterval: EVENTS_REFRESH_MS,
  });
  const latest = events.data;
  return (
    <Section title={<Trans>Latest event</Trans>} action={allEvents}>
      {events.isError && events.data !== undefined ? (
        <InlineError
          message={t`The latest event could not be refreshed.`}
          onRetry={() => void events.refetch()}
          isRetrying={events.isFetching}
        />
      ) : null}
      {events.data === undefined ? (
        events.isError ? (
          <ErrorState
            message={t`The latest event could not be loaded.`}
            onRetry={() => void events.refetch()}
            isRetrying={events.isFetching}
          />
        ) : (
          <SkeletonRows label={t`Loading latest event`} rows={1} />
        )
      ) : latest == null ? (
        <p className="text-sm text-muted-foreground">
          <Trans>None yet</Trans>
        </p>
      ) : (
        <div className="@container">
          <EventTable
            integration={integration}
            events={[latest]}
            onOpen={setOpened}
          />
        </div>
      )}
      {opened === undefined ? null : (
        <EventDialog
          integration={integration}
          event={opened}
          onClose={() => {
            setOpened(undefined);
          }}
        />
      )}
    </Section>
  );
}
