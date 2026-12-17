import { Trans, useLingui } from "@lingui/react/macro";
import type { UseQueryResult } from "@tanstack/react-query";

import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { RelativeTime } from "@/components/ui/relative-time";
import type { GrantEventDto, GrantHistoryDto } from "@/definitions/grant.defn";

export function GrantHistory({
  history,
}: {
  history: UseQueryResult<GrantHistoryDto>;
}) {
  const { t } = useLingui();
  return (
    <Section title={<Trans>History</Trans>}>
      {history.isError ? (
        <ErrorState
          message={<Trans>Could not load the access history.</Trans>}
          onRetry={() => {
            void history.refetch();
          }}
          isRetrying={history.isFetching}
        />
      ) : history.data === undefined ? (
        <SkeletonRows label={t`Loading history`} />
      ) : history.data.events.length === 0 ? (
        <EmptyState
          title={<Trans>No history yet.</Trans>}
          description={
            <Trans>Grants, revocations and removals will appear here.</Trans>
          }
        />
      ) : (
        <ol className="divide-y border-y">
          {history.data.events.toReversed().map((event) => (
            <li key={event.id} className="space-y-1 py-3 text-sm break-words">
              <p>
                <Change event={event} />
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>{event.actor?.name ?? <Trans>System</Trans>}</span>
                <RelativeTime date={event.createdAt} />
              </p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function Change({ event }: { event: GrantEventDto }) {
  const name = event.recipient.name;
  const level = event.level ?? "";
  if (event.recipient.kind === "scope") {
    switch (event.change) {
      case "granted":
        return <Trans>Granted to the scope {name}</Trans>;
      case "level_changed":
        return (
          <Trans>
            Changed the level of the scope {name} to {level}
          </Trans>
        );
      case "revoked":
        return <Trans>Revoked from the scope {name}</Trans>;
      case "removed":
        return <Trans>Removed from the scope {name} when it was deleted</Trans>;
    }
  }
  switch (event.change) {
    case "granted":
      return <Trans>Granted to {name}</Trans>;
    case "level_changed":
      return (
        <Trans>
          Changed the level of {name} to {level}
        </Trans>
      );
    case "revoked":
      return <Trans>Revoked from {name}</Trans>;
    case "removed":
      return <Trans>Removed from {name} when it was deleted</Trans>;
  }
}
