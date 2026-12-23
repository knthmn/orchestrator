import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link, linkOptions } from "@tanstack/react-router";

import { InlineError, SkeletonRows } from "@/components/page/ListStates";
import { RelatedRecordsSummary } from "@/components/page/RelatedRecordsSummary";
import { Section } from "@/components/page/Section";
import type { AgentDto } from "@/definitions/agent.defn";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

const VISIBLE = 5;

export function AgentConnections({ agent }: { agent: AgentDto }) {
  const { t } = useLingui();
  const summarize = useGrantSummary();
  const query = useQuery(orpc.integrations.list.queryOptions());
  const connections = (query.data?.integrations ?? [])
    .flatMap((connection) => {
      const grants = connection.grants.filter(({ recipient }) =>
        recipient.kind === "agent"
          ? recipient.id === agent.id
          : recipient.id === agent.scopeId,
      );
      return grants.length === 0 ? [] : [{ connection, grants }];
    })
    .toSorted((a, b) => a.connection.name.localeCompare(b.connection.name));
  const total = connections.length;
  const records = connections.map(({ connection, grants }) => ({
    id: connection.id,
    label: connection.name,
    description: summarize(grants),
    link: linkOptions({
      to: "/settings/integrations/$integrationId",
      params: { integrationId: connection.id },
      search: { tab: "access" },
    }),
  }));
  return (
    <Section
      title={<Trans>Connections</Trans>}
      count={query.data === undefined ? undefined : total}
    >
      {query.isPending ? (
        <SkeletonRows rows={2} label={t`Loading connections…`} />
      ) : null}
      {query.isError ? (
        <InlineError
          message={<Trans>Connections could not be loaded.</Trans>}
          onRetry={() => void query.refetch()}
          isRetrying={query.isFetching}
        />
      ) : null}
      {query.data === undefined ? null : connections.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>This agent can use no connections.</Trans>
        </p>
      ) : (
        <div className="space-y-2">
          <ul className="divide-y border-y text-sm">
            {records.slice(0, VISIBLE).map((record) => (
              <li key={record.id} className="min-w-0 py-2">
                <Link
                  {...record.link}
                  className="block truncate rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={record.label}
                >
                  {record.label}
                </Link>
                <p className="text-xs [overflow-wrap:anywhere] text-muted-foreground">
                  {record.description}
                </p>
              </li>
            ))}
          </ul>
          {records.length > VISIBLE ? (
            <RelatedRecordsSummary
              title={t`Connections`}
              items={records}
              summary={<Trans>Show all {total}</Trans>}
            />
          ) : null}
        </div>
      )}
    </Section>
  );
}

function useGrantSummary() {
  const { t } = useLingui();
  return (grants: IntegrationDto["grants"]) => {
    const level = grants.some((grant) => grant.level === "command")
      ? t`Native tools and commands`
      : t`Native tools`;
    const scope = grants.find((grant) => grant.recipient.kind === "scope");
    if (scope?.recipient.kind !== "scope")
      return t`${level}. Granted to this agent.`;
    const scopeName = scope.recipient.name;
    return grants.some((grant) => grant.recipient.kind === "agent")
      ? t`${level}. Granted to this agent and through ${scopeName}.`
      : t`${level}. Through ${scopeName}.`;
  };
}
