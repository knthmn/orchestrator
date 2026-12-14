import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import * as z from "zod";

import type { BreadcrumbRendererProps } from "@/components/page/Breadcrumbs";
import {
  listSearchSchema,
  readListSort,
  nextListSort,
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
import { ScopePicker } from "@/components/ui/scope-picker";
import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { IntegrationDialog } from "../-integrations/IntegrationDialog";
import {
  integrationSortKeys,
  IntegrationList,
} from "../-integrations/IntegrationList";

export const Route = createFileRoute("/_authenticated/settings/integrations/")({
  component: IntegrationsPage,
  staticData: {
    Breadcrumb: ({ render }: BreadcrumbRendererProps) =>
      render({
        label: <Trans>Integrations</Trans>,
        linkOptions: { to: "/settings/integrations" },
      }),
  },
  validateSearch: listSearchSchema(integrationSortKeys).extend({
    scope: z.string().optional().catch(undefined),
  }),
  head: () => ({ meta: [{ title: getI18n()._(msg`Integrations`) }] }),
});

function IntegrationsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const identities = useQuery(orpc.integrations.identities.queryOptions());
  const kinds = useQuery(orpc.integrations.kinds.queryOptions());
  const { t } = useLingui();
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState("");

  const scopeList = scopes.data?.scopes ?? [];
  const filterScope = scopeList.find((scope) => scope.slug === search.scope);
  const initialReadFailed = [integrations, scopes, identities, kinds].some(
    (query) => query.isError && query.data === undefined,
  );
  const ReadError = initialReadFailed ? ErrorState : InlineError;
  const close = () => {
    setCreating(false);
  };
  const dialogProps = {
    kinds: kinds.data?.kinds ?? [],
    scopes: scopeList,
    defaultScopeId: filterScope?.id,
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
            disabled={
              kinds.data === undefined ||
              scopes.data === undefined ||
              kinds.data.kinds.length === 0
            }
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
          <ScopePicker
            scopes={scopeList}
            value={filterScope?.id ?? null}
            variant="filter"
            onValueChange={(scopeId) => {
              const scope = scopeList.find((item) => item.id === scopeId)?.slug;
              void navigate({ search: { ...search, scope, page: undefined } });
            }}
          />
        </ListToolbar>
        {integrations.isError ||
        scopes.isError ||
        identities.isError ||
        kinds.isError ? (
          <ReadError
            message={
              initialReadFailed ? (
                <Trans>Integrations could not be loaded.</Trans>
              ) : (
                <Trans>Integrations could not be refreshed.</Trans>
              )
            }
            isRetrying={
              integrations.isFetching ||
              scopes.isFetching ||
              identities.isFetching ||
              kinds.isFetching
            }
            onRetry={() => {
              void integrations.refetch();
              void scopes.refetch();
              void identities.refetch();
              void kinds.refetch();
            }}
          />
        ) : null}
        {integrations.data !== undefined &&
        scopes.data !== undefined &&
        identities.data !== undefined &&
        kinds.data !== undefined ? (
          <IntegrationList
            integrations={integrations.data.integrations}
            scopeId={
              search.scope === undefined ? undefined : (filterScope?.id ?? "")
            }
            scopes={scopes.data.scopes}
            identities={identities.data.identities}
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
