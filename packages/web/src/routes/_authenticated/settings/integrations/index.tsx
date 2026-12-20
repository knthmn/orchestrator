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

import { takeIdentityLinkResult } from "../-integrations/identityLinkResult";
import { IntegrationDialog } from "../-integrations/IntegrationDialog";
import {
  integrationSortKeys,
  IntegrationList,
} from "../-integrations/IntegrationList";

export const Route = createFileRoute("/_authenticated/settings/integrations/")({
  component: IntegrationsPage,
  validateSearch: listSearchSchema(integrationSortKeys).extend({
    scope: scopeFilterSearch,
    agent: scopeFilterSearch,
  }),
});

function IntegrationsPage() {
  const search = Route.useSearch();
  const [identityLink] = useState(takeIdentityLinkResult);
  const navigate = Route.useNavigate();
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const identities = useQuery(orpc.integrations.identities.queryOptions());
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
  const queries = [integrations, scopes, agents, identities, kinds];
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
      setNotice(t`Saved the ${name} integration.`);
    },
    onClose: close,
  };

  return (
    <>
      <PageHeader
        title={<Trans>Integrations</Trans>}
        count={integrations.data?.integrations.length}
        actions={
          <Button
            disabled={kinds.data === undefined || kinds.data.kinds.length === 0}
            onClick={() => {
              setNotice("");
              setCreating(true);
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>New integration</Trans>
          </Button>
        }
      />
      <div className="mt-6 space-y-4">
        <p role="status" className="sr-only">
          {notice}
        </p>
        <ListToolbar>
          <ListSearch
            value={search.q ?? ""}
            label={t`Search integrations`}
            placeholder={t`Search integrations`}
            onChange={(q) =>
              void navigate({
                search: { ...search, q: q || undefined, page: undefined },
              })
            }
          />
          {(integrations.data?.integrations.length ?? 0) > 0 ? (
            <a
              href="#integration-people"
              className="inline-flex min-h-8 items-center rounded-sm px-2 text-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
            >
              <Trans>People</Trans>
            </a>
          ) : null}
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
        </ListToolbar>
        {queries.some((query) => query.isError) ? (
          <ReadError
            message={
              initialReadFailed ? (
                <Trans>Integrations could not be loaded.</Trans>
              ) : (
                <Trans>Integrations could not be refreshed.</Trans>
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
        identities.data !== undefined &&
        kinds.data !== undefined ? (
          <IntegrationList
            integrations={integrations.data.integrations}
            scopeIds={scopeIds}
            agentIds={agentIds}
            scopes={scopes.data.scopes}
            identities={identities.data.identities}
            identityLink={identityLink}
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
          <SkeletonRows variant="prose" label={t`Loading integrations…`} />
        )}
      </div>

      {creating ? <IntegrationDialog {...dialogProps} /> : null}
    </>
  );
}
