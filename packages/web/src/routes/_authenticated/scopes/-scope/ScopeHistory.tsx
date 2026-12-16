import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import {
  ErrorState,
  EmptyState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  ScopeEventAgent,
  ScopeActor,
  ScopeEventChange,
  ScopeDto,
} from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import type { ScopesSearchParams } from "./scopesSearch";

export function ScopeHistory({
  scopes,
  scope,
  search,
}: {
  scopes: ScopeDto[];
  scope: ScopeDto;
  search: ScopesSearchParams;
}) {
  const { t } = useLingui();
  const page = search.historyPage ?? 0;
  const history = useQuery({
    ...orpc.scopes.history.queryOptions({ input: { scopeId: scope.id, page } }),
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  return (
    <Section title={<Trans>History</Trans>}>
      {history.isError ? (
        <ErrorState
          message={<Trans>Could not load history for this scope.</Trans>}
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
            <Trans>
              Scope creation, moves, manager changes and default agent changes
              will appear here.
            </Trans>
          }
        />
      ) : (
        <ol className="divide-y border-y">
          {history.data.events.map((event) => (
            <li key={event.id} className="space-y-1 py-3 text-sm break-words">
              <p>
                <Change scopes={scopes} change={event.change} />
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>
                  <Actor actor={event.actor} />
                </span>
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
    </Section>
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

function Change({
  change,
  scopes,
}: {
  change: ScopeEventChange;
  scopes: ScopeDto[];
}) {
  switch (change.kind) {
    case "moved": {
      const reference = (item: typeof change.previous) => {
        const label = `${item.name} (@${item.slug})`;
        return scopes.some((s) => s.id === item.id) ? (
          <Link
            className="underline underline-offset-2"
            to="/scopes/$scope"
            params={{ scope: item.slug }}
          >
            {label}
          </Link>
        ) : (
          label
        );
      };
      const old = reference(change.previous),
        parent = reference(change.current);
      const count = change.released;
      return (
        <>
          <Trans>
            Moved from {old} to {parent}.
          </Trans>
          {count > 0 ? <Trans> Released claims: {count}.</Trans> : null}
        </>
      );
    }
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
