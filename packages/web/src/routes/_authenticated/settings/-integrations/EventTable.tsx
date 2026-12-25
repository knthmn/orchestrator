import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import type { RefObject } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import { type DataColumn, DataTable } from "@/components/page/DataTable";
import type { ListSort } from "@/components/page/listSearch";
import {
  type IndicatorState,
  StateIndicator,
} from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type {
  INTEGRATION_EVENT_SORT_KEYS,
  IntegrationEventDto,
  IntegrationEventOutcome,
} from "@/definitions/integrationEvent.defn";

import { useEventLabels } from "./useEventLabels";

export type EventSortKey = (typeof INTEGRATION_EVENT_SORT_KEYS)[number];

const OUTCOME_STATES: Record<IntegrationEventOutcome, IndicatorState> = {
  delivered: "quiet",
  skipped: "attention",
  rejected: "failed",
  failed: "failed",
  pending: "working",
  ignored: "quiet",
  "not recorded": "quiet",
};

export function EventOutcome({
  outcome,
}: {
  outcome: IntegrationEventOutcome;
}) {
  const labels = useEventLabels();
  return (
    <StateIndicator state={OUTCOME_STATES[outcome]}>
      {labels.outcomes[outcome]}
    </StateIndicator>
  );
}

export function EventDetail({
  event,
  service,
}: {
  event: IntegrationEventDto;
  service: string;
}) {
  const labels = useEventLabels();
  const through = event.routedThrough;
  const throughName = through?.name;
  return (
    <div className="space-y-0.5 [overflow-wrap:anywhere] whitespace-normal text-muted-foreground">
      {event.outcome === "delivered" && event.reason === null ? (
        event.agentIds.map((agentId) => (
          <p key={agentId} className="text-foreground">
            <Link
              to="/agents/$agentId"
              params={{ agentId }}
              className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <AgentNameById agentId={agentId} wrap />
            </Link>
          </p>
        ))
      ) : (
        <p>{labels.detail(event, service)}</p>
      )}
      {through === null ? null : (
        <p>
          <Trans>
            Routed by{" "}
            <Link
              to="/settings/integrations/$integrationId"
              params={{ integrationId: through.id }}
              className="underline underline-offset-4"
            >
              {throughName}
            </Link>
          </Trans>
        </p>
      )}
    </div>
  );
}

export function EventTable({
  integration,
  events,
  tableRef,
  sort,
  onSort,
  onOpen,
}: {
  integration: IntegrationDto;
  events: IntegrationEventDto[];
  tableRef?: RefObject<HTMLTableElement | null>;
  sort?: ListSort<EventSortKey>;
  onSort?: (key: EventSortKey) => void;
  onOpen: (event: IntegrationEventDto) => void;
}) {
  const { t } = useLingui();
  const labels = useEventLabels();
  const service = integration.kindName;
  const missing = (
    <span className="text-muted-foreground">
      <Trans>Not recorded</Trans>
    </span>
  );
  const columns: DataColumn<IntegrationEventDto, EventSortKey>[] = [
    {
      id: "time",
      header: t`Time`,
      sortKey: "time",
      visibleFrom: "lg",
      className: "w-24",
      cell: (event) => <RelativeTime date={event.receivedAt} />,
    },
    {
      id: "sender",
      header: t`Sender`,
      sortKey: "sender",
      keepOnMobile: true,
      className: "@max-[44rem]:ps-0",
      cell: (event) => {
        const name = labels.sender(event);
        const secondary = labels.senderDetail(event);
        const object = event.objectLabel ?? event.objectRef;
        return (
          <div className="min-w-0 py-2">
            <p className="truncate font-medium" title={name ?? undefined}>
              {name ?? missing}
            </p>
            {secondary === null ? null : (
              <p
                className="truncate text-xs text-muted-foreground"
                title={secondary}
              >
                {secondary}
              </p>
            )}
            <div className="text-xs whitespace-normal text-muted-foreground @min-[44rem]:hidden">
              <RelativeTime date={event.receivedAt} />
              {object === null ? null : (
                <p className="line-clamp-2 [overflow-wrap:anywhere]">
                  {object}
                </p>
              )}
            </div>
          </div>
        );
      },
    },
    ...(integration.account === null
      ? [
          {
            id: "object",
            header: t`Object`,
            sortKey: "object" as const,
            visibleFrom: "lg" as const,
            cell: (event: IntegrationEventDto) => {
              const object = event.objectLabel ?? event.objectRef;
              return object === null ? (
                missing
              ) : (
                <span
                  title={object}
                  className="line-clamp-2 [overflow-wrap:anywhere] whitespace-normal"
                >
                  {object}
                </span>
              );
            },
          },
        ]
      : []),
    {
      id: "outcome",
      header: t`Outcome`,
      sortKey: "outcome",
      keepOnMobile: true,
      className: "w-36 @max-[44rem]:w-42",
      cell: (event) => (
        <div className="py-2">
          <EventOutcome outcome={event.outcome} />
          <div className="mt-1 text-xs @min-[44rem]:hidden">
            <EventDetail event={event} service={service} />
          </div>
        </div>
      ),
    },
    {
      id: "details",
      header: t`Details`,
      visibleFrom: "lg",
      className: "w-52",
      cell: (event) => (
        <div className="py-2">
          <EventDetail event={event} service={service} />
        </div>
      ),
    },
    {
      id: "open",
      header: (
        <span className="sr-only">
          <Trans>Open</Trans>
        </span>
      ),
      keepOnMobile: true,
      align: "end",
      className: "w-10",
      cell: (event) => {
        const sender = labels.sender(event);
        const outcome = labels.outcomes[event.outcome];
        return (
          <Button
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={
              sender === null
                ? t`Open event: ${outcome}`
                : t`Open event from ${sender}: ${outcome}`
            }
            onClick={() => {
              onOpen(event);
            }}
          >
            <ChevronRightIcon aria-hidden className="rtl:rotate-180" />
          </Button>
        );
      },
    },
  ];
  return (
    <DataTable
      caption={t`Events`}
      rows={events}
      getRowId={(event) => event.id}
      columns={columns}
      sort={sort}
      {...(tableRef === undefined ? {} : { focusRef: tableRef })}
      {...(onSort === undefined ? {} : { onSort })}
    />
  );
}
