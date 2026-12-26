import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import {
  recipientOptions,
  type RecipientValue,
} from "@/components/grants/recipientOptions";
import {
  listSearchSchema,
  readListSort,
  nextListSort,
  scopeFilterSearch,
  writeListSort,
} from "@/components/page/listSearch";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/searchable-select";
import { orpc } from "@/lib/orpc";

import {
  CONNECTION_ATTENTION,
  connectionAttention,
} from "../-integrations/connectionAttention";
import { CustomWebhooks } from "../-integrations/CustomWebhooks";
import { IntegrationDialog } from "../-integrations/IntegrationDialog";
import {
  integrationSortKeys,
  IntegrationList,
} from "../-integrations/IntegrationList";
import { IntegrationTabs } from "../-integrations/IntegrationTabs";
import {
  connectionService,
  useConnectionLabels,
} from "../-integrations/useConnectionLabels";

export const Route = createFileRoute("/_authenticated/settings/integrations/")({
  component: IntegrationsPage,
  validateSearch: listSearchSchema(integrationSortKeys).extend({
    scope: scopeFilterSearch,
    agent: scopeFilterSearch,
    service: scopeFilterSearch,
    problem: scopeFilterSearch,
  }),
});

function IntegrationsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const kinds = useQuery(orpc.integrations.kinds.queryOptions());
  const { t, i18n } = useLingui();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");

  const scopeList = scopes.data?.scopes ?? [];
  const agentList = agents.data?.agents ?? [];
  const scopeIds = new Set(
    scopeList
      .filter((scope) => search.scope?.includes(scope.slug))
      .map((scope) => scope.id),
  );
  const agentIds = new Set(
    agentList
      .filter((agent) => search.agent?.includes(agent.address))
      .map((agent) => agent.id),
  );
  const filterValue: RecipientValue[] = [
    ...[...scopeIds].map((id) => `scope:${id}` as const),
    ...[...agentIds].map((id) => `agent:${id}` as const),
  ];
  const options = recipientOptions({
    i18n,
    agents: agentList,
    keepAgentIds: [...agentIds],
    scopes: scopeList,
    labels: {
      scopes: t`Scopes`,
      agentCount: (count) =>
        count === 0
          ? t`No agents yet`
          : count === 1
            ? t`1 agent`
            : t`${count} agents`,
      granted: "",
    },
  })(new Set());
  const labels = useConnectionLabels();
  const rows = integrations.data?.integrations ?? [];
  const services = new Map(
    rows.map((item) => [connectionService(item), labels.service(item)]),
  );
  const problems = CONNECTION_ATTENTION.filter((key) =>
    search.problem?.includes(key),
  );
  const present = new Set(rows.flatMap(connectionAttention));
  const queries = [integrations, scopes, agents, kinds];
  const initialReadFailed = queries.some(
    (query) => query.isError && query.data === undefined,
  );
  const ReadError = initialReadFailed ? ErrorState : InlineError;
  const close = () => {
    setCreating(false);
  };
  const dialogProps = {
    kinds: kinds.data?.kinds ?? [],
    onSaved: (name: string) => {
      setNotice(t`Saved the ${name} connection.`);
    },
    onClose: close,
  };

  return (
    <>
      <PageHeader
        title={<Trans>Integrations</Trans>}
        actions={
          <Button
            disabled={kinds.data === undefined || kinds.data.kinds.length === 0}
            onClick={() => {
              setNotice("");
              setCreating(true);
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>New connection</Trans>
          </Button>
        }
      />
      <div className="mt-6">
        <IntegrationTabs />
      </div>
      <div className="mt-6 space-y-3">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ListToolbar>
          <ListSearch
            value={search.q ?? ""}
            label={t`Search connections`}
            placeholder={t`Search connections`}
            onChange={(q) =>
              void navigate({
                search: { ...search, q: q || undefined, page: undefined },
              })
            }
          />
          <MultiSelect
            label={t`Granted to`}
            options={options}
            unknownLabel={t`Agent unavailable`}
            value={filterValue}
            searchPlaceholder={t`Search scopes and agents`}
            onValueChange={(values) => {
              const slugs = scopeList
                .filter((scope) => values.includes(`scope:${scope.id}`))
                .map((scope) => scope.slug);
              const addresses = agentList
                .filter((agent) => values.includes(`agent:${agent.id}`))
                .map((agent) => agent.address);
              void navigate({
                search: {
                  ...search,
                  page: undefined,
                  scope: slugs.length === 0 ? undefined : slugs,
                  agent: addresses.length === 0 ? undefined : addresses,
                },
              });
            }}
          />
          <MultiSelect
            label={t`Service`}
            options={[...services]
              .map(([value, label]) => ({ value, label }))
              .toSorted((a, b) => a.label.localeCompare(b.label))}
            unknownLabel={t`Service without connections`}
            value={search.service ?? []}
            onValueChange={(values) =>
              void navigate({
                search: {
                  ...search,
                  page: undefined,
                  service: values.length === 0 ? undefined : values,
                },
              })
            }
          />
          <MultiSelect
            label={t`Problem`}
            options={CONNECTION_ATTENTION.filter(
              (key) => present.has(key) || problems.includes(key),
            ).map((value) => ({ value, label: labels.attention[value] }))}
            value={problems}
            onValueChange={(values) =>
              void navigate({
                search: {
                  ...search,
                  page: undefined,
                  problem: values.length === 0 ? undefined : values,
                },
              })
            }
          />
        </ListToolbar>
        {queries.some((query) => query.isError) ? (
          <ReadError
            message={
              initialReadFailed ? (
                <Trans>Connections could not be loaded.</Trans>
              ) : (
                <Trans>Connections could not be refreshed.</Trans>
              )
            }
            isRetrying={queries.some((query) => query.isFetching)}
            onRetry={() => {
              for (const query of queries) void query.refetch();
            }}
          />
        ) : null}
        {integrations.data !== undefined &&
        scopes.data !== undefined &&
        agents.data !== undefined &&
        kinds.data !== undefined ? (
          <IntegrationList
            integrations={integrations.data.integrations}
            scopeIds={scopeIds}
            agentIds={agentIds}
            services={search.service}
            problems={problems}
            scopes={scopes.data.scopes}
            query={search.q}
            sort={readListSort(search)}
            page={search.page}
            onPage={(page) => void navigate({ search: { ...search, page } })}
            onSort={(key) =>
              void navigate({
                search: {
                  ...search,
                  ...writeListSort(
                    nextListSort(
                      readListSort(search) ?? { key: "name", direction: "asc" },
                      key,
                    ),
                  ),
                  page: undefined,
                },
              })
            }
          />
        ) : initialReadFailed ? null : (
          <SkeletonRows variant="prose" label={t`Loading connections…`} />
        )}
        <CustomWebhooks />
      </div>

      {creating ? <IntegrationDialog {...dialogProps} /> : null}
    </>
  );
}
