import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Button } from "@/components/ui/button";
import type {
  ScopeEventAgent,
  ScopeActor,
  ScopeEventChange,
  ScopeDto,
} from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeHistory({
  scope,
  search,
}: {
  scope: ScopeDto;
  search: ScopesSearchParams;
}) {
  const { t, i18n } = useLingui();
  const page = search.historyPage ?? 0;
  const history = useQuery({
    ...orpc.scopes.history.queryOptions({ input: { scopeId: scope.id, page } }),
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  return (
    <section
      aria-labelledby="scope-history-title"
      className="space-y-3 border-t pt-4"
    >
      <h3 id="scope-history-title" className="text-heading">
        <Trans>History</Trans>
      </h3>
      {history.isError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="text-sm">
            <Trans>Could not load history for this scope.</Trans>
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void history.refetch();
            }}
          >
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : history.data === undefined ? (
        <div
          role="status"
          aria-label={t`Loading history`}
          className="space-y-3"
        >
          {[0, 1, 2].map((key) => (
            <div key={key} className="h-10 animate-pulse rounded bg-muted" />
          ))}
        </div>
      ) : history.data.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            Scope creation, manager changes and default agent changes will
            appear here.
          </Trans>
        </p>
      ) : (
        <ol className="divide-y">
          {history.data.events.map((event) => (
            <li key={event.id} className="space-y-1 py-3 text-sm break-words">
              <p>
                <Change change={event.change} />
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>
                  <Actor actor={event.actor} />
                </span>
                <time
                  dateTime={event.createdAt.toISOString()}
                  title={new Intl.DateTimeFormat(i18n.locale, {
                    dateStyle: "full",
                    timeStyle: "long",
                  }).format(event.createdAt)}
                >
                  {relativeTime(
                    i18n.locale,
                    event.createdAt,
                    history.dataUpdatedAt,
                  )}
                </time>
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
              render={
                <Link
                  to="/scopes/$scope"
                  params={{ scope: scope.slug }}
                  search={{ ...search, historyPage: page - 1 }}
                />
              }
            >
              <Trans>Newer</Trans>
            </Button>
          ) : null}
          {history.data?.hasMore === true ? (
            <Button
              variant="outline"
              size="sm"
              render={
                <Link
                  to="/scopes/$scope"
                  params={{ scope: scope.slug }}
                  search={{ ...search, historyPage: page + 1 }}
                />
              }
            >
              <Trans>Older</Trans>
            </Button>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}

function AgentName({ agent }: { agent: ScopeEventAgent }) {
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId: agent.id }}
      className="underline underline-offset-4"
    >
      {agent.name}
    </Link>
  );
}

function Change({ change }: { change: ScopeEventChange }) {
  switch (change.kind) {
    case "created":
      return <Trans>Created this scope.</Trans>;
    case "manages":
      return change.manages ? (
        <Trans>
          Gave Manages scope to <AgentName agent={change.agent} />.
        </Trans>
      ) : (
        <Trans>
          Took Manages scope from <AgentName agent={change.agent} />.
        </Trans>
      );
    case "default":
      return change.current === null ? (
        <Trans>
          Cleared the default agent. Inherits from the parent scope.
        </Trans>
      ) : (
        <Trans>
          Set <AgentName agent={change.current} /> as the default agent.
        </Trans>
      );
  }
}

function relativeTime(locale: string, date: Date, now: number) {
  const seconds = Math.min(0, Math.round((date.getTime() - now) / 1000));
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (Math.abs(seconds) < 60) return formatter.format(seconds, "second");
  if (Math.abs(seconds) < 3600)
    return formatter.format(Math.round(seconds / 60), "minute");
  if (Math.abs(seconds) < 86400)
    return formatter.format(Math.round(seconds / 3600), "hour");
  return formatter.format(Math.round(seconds / 86400), "day");
}

function Actor({ actor }: { actor: ScopeActor }) {
  const name = actor.name;
  return actor.kind === "agent" ? (
    <Trans>
      By <AgentName agent={actor} />
    </Trans>
  ) : (
    <Trans>By {name}</Trans>
  );
}
