import { Trans, useLingui } from "@lingui/react/macro";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { AgentNameById } from "@/components/agent/AgentName";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type { GrantEventDto, GrantHistoryDto } from "@/definitions/grant.defn";

export function GrantHistory({
  query,
}: {
  query: (
    page: number,
  ) => UseQueryOptions<GrantHistoryDto, Error, GrantHistoryDto>;
}) {
  const { t } = useLingui();
  const [page, setPage] = useState(0);
  const history = useQuery({ ...query(page), refetchOnMount: "always" });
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
          {history.data.events.map((event) => (
            <li key={event.id} className="space-y-1 py-3 text-sm break-words">
              <p>
                <Change event={event} />
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                {event.actor?.kind === "agent" ? (
                  <AgentNameById agentId={event.actor.id} />
                ) : (
                  <span>{event.actor?.name ?? <Trans>System</Trans>}</span>
                )}
                <RelativeTime date={event.createdAt} />
              </p>
            </li>
          ))}
        </ol>
      )}
      {page > 0 || history.data?.hasMore === true ? (
        <nav aria-label={t`History pages`} className="flex justify-end gap-2">
          {page > 0 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPage(page - 1);
              }}
            >
              <Trans>Newer</Trans>
            </Button>
          ) : null}
          {history.data?.hasMore === true ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setPage(page + 1);
              }}
            >
              <Trans>Older</Trans>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </Section>
  );
}

function Change({ event }: { event: GrantEventDto }) {
  const { t } = useLingui();
  const name =
    event.recipient.kind === "agent" ? (
      <AgentNameById agentId={event.recipient.id} />
    ) : (
      event.recipient.name
    );
  const level =
    event.level === "command"
      ? t`native tools and commands`
      : event.level === "native"
        ? t`native tools`
        : null;
  if (event.recipient.kind === "trigger") {
    switch (event.change) {
      case "granted":
      case "level_changed":
        return <Trans>Granted to the trigger {name}</Trans>;
      case "revoked":
        return <Trans>Revoked from the trigger {name}</Trans>;
      case "removed":
        return <Trans>Removed from the trigger {name} by a deletion</Trans>;
    }
  }
  const scope = event.recipient.kind === "scope";
  switch (event.change) {
    case "granted":
      return level === null ? (
        scope ? (
          <Trans>Granted to the scope {name}</Trans>
        ) : (
          <Trans>Granted to {name}</Trans>
        )
      ) : scope ? (
        <Trans>
          Granted to the scope {name} with {level}
        </Trans>
      ) : (
        <Trans>
          Granted to {name} with {level}
        </Trans>
      );
    case "level_changed":
      return scope ? (
        <Trans>
          Changed the scope {name} to {level}
        </Trans>
      ) : (
        <Trans>
          Changed {name} to {level}
        </Trans>
      );
    case "revoked":
      return level === null ? (
        scope ? (
          <Trans>Revoked from the scope {name}</Trans>
        ) : (
          <Trans>Revoked from {name}</Trans>
        )
      ) : scope ? (
        <Trans>
          Revoked {level} from the scope {name}
        </Trans>
      ) : (
        <Trans>
          Revoked {level} from {name}
        </Trans>
      );
    case "removed":
      return level === null ? (
        scope ? (
          <Trans>Removed from the scope {name} by a deletion</Trans>
        ) : (
          <Trans>Removed from {name} by a deletion</Trans>
        )
      ) : scope ? (
        <Trans>
          Removed {level} from the scope {name} by a deletion
        </Trans>
      ) : (
        <Trans>
          Removed {level} from {name} by a deletion
        </Trans>
      );
  }
}
