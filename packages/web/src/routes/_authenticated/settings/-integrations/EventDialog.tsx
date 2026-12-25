import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";

import { Fact, Facts } from "@/components/page/Facts";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatExactTime } from "@/components/ui/relative-time";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { IntegrationEventDto } from "@/definitions/integrationEvent.defn";
import { orpc } from "@/lib/orpc";

import { LogLine } from "../../triggers/-trigger/RunDetails";
import { EventDetail, EventOutcome } from "./EventTable";
import { useEventLabels } from "./useEventLabels";

export const EVENTS_REFRESH_MS = 15_000;

export function EventDialog({
  integration,
  event,
  onClose,
}: {
  integration: IntegrationDto;
  event: IntegrationEventDto;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const labels = useEventLabels();
  const details = useQuery({
    ...orpc.integrations.event.queryOptions({
      input: { integrationId: integration.id, eventId: event.id },
    }),
    refetchOnMount: "always",
    refetchInterval: EVENTS_REFRESH_MS,
  });
  const shown = details.data ?? event;
  const service = integration.kindName;
  const sender = labels.sender(shown);
  const senderDetail = labels.senderDetail(shown);
  const response = details.data?.response ?? null;
  const log = details.data?.log ?? [];
  const ciSummary = details.data?.ciSummary ?? null;
  const time = formatExactTime(i18n.locale, shown.receivedAt);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {event.ciCommit === null ? (
              <Trans>Event, {time}</Trans>
            ) : (
              <Trans>CI summary, {time}</Trans>
            )}
          </DialogTitle>
        </DialogHeader>
        <div className="min-w-0 space-y-5">
          {details.isError && details.data !== undefined ? (
            <InlineError
              message={t`The event could not be refreshed.`}
              onRetry={() => void details.refetch()}
              isRetrying={details.isFetching}
            />
          ) : null}
          <div className="space-y-1 text-sm">
            <EventOutcome outcome={shown.outcome} />
            <EventDetail event={shown} service={service} />
            {shown.error === null || shown.outcome === "failed" ? null : (
              <p className="[overflow-wrap:anywhere] text-muted-foreground">
                {shown.error}
              </p>
            )}
          </div>
          <Facts>
            {shown.ciCommit === null ? (
              <Fact label={<Trans>Sender</Trans>}>
                {sender ?? (
                  <span className="text-muted-foreground">
                    <Trans>Not recorded</Trans>
                  </span>
                )}
                {senderDetail === null ? null : (
                  <span className="block text-xs text-muted-foreground">
                    {senderDetail}
                  </span>
                )}
              </Fact>
            ) : (
              <Fact label={<Trans>Commit</Trans>}>
                <span className="font-mono text-xs break-all">
                  {shown.ciCommit}
                </span>
              </Fact>
            )}
            {integration.account === null ? (
              <Fact label={<Trans>Object</Trans>}>
                {shown.objectLabel ?? shown.objectRef ?? (
                  <span className="text-muted-foreground">
                    <Trans>Not recorded</Trans>
                  </span>
                )}
                {shown.objectLabel === null ||
                shown.objectRef === null ? null : (
                  <span className="block font-mono text-xs text-muted-foreground">
                    {shown.objectRef}
                  </span>
                )}
              </Fact>
            ) : null}
            {response === null ? null : (
              <Fact label={<Trans>Response to {service}</Trans>}>
                {response.status} {response.body}
              </Fact>
            )}
          </Facts>
          {details.isError && details.data === undefined ? (
            <ErrorState
              message={t`The event's details could not be loaded.`}
              onRetry={() => void details.refetch()}
              isRetrying={details.isFetching}
            />
          ) : details.isPending ? (
            <SkeletonRows label={t`Loading event`} rows={1} />
          ) : ciSummary !== null ? (
            <section className="space-y-1">
              <h3 className="text-xs text-muted-foreground">
                <Trans>Message</Trans>
              </h3>
              <p className="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
                {ciSummary}
              </p>
            </section>
          ) : log.length === 0 ? null : (
            <section className="space-y-1">
              <h3 className="text-xs text-muted-foreground">
                <Trans>Log</Trans>
              </h3>
              <ul className="space-y-1 font-mono text-xs">
                {log.map((entry, index) => (
                  <li key={String(index)} className="break-all">
                    <LogLine entry={entry} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
