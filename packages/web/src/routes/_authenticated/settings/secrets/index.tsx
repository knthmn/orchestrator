import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import * as z from "zod";

import {
  recipientOptions,
  type RecipientValue,
} from "@/components/grants/recipientOptions";
import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import {
  clampPage,
  listSearchSchema,
  readListSort,
  nextListSort,
  scopeFilterSearch,
  writeListSort,
} from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";
import { useStableOrder } from "@/components/page/useStableOrder";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { Button } from "@/components/ui/button";
import { MultiSelect } from "@/components/ui/searchable-select";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";

import { filterSecrets } from "../-secrets/filterSecrets";
import { SecretDialog } from "../-secrets/SecretDialog";

export const Route = createFileRoute("/_authenticated/settings/secrets/")({
  component: SecretsPage,
  validateSearch: listSearchSchema(["key", "state"] as const).extend({
    scope: scopeFilterSearch,
    agent: scopeFilterSearch,
    needsValue: z.boolean().optional().catch(undefined),
  }),
});

function SecretsPage() {
  const { t } = useLingui();
  const searchId = useId();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const agents = useQuery(orpc.agents.list.queryOptions());
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const requests = [secrets, agents, scopes];
  const initialError = requests.some(
    (request) => request.isError && request.data === undefined,
  );
  const refreshError =
    requests.some((request) => request.isError) &&
    requests.every((request) => request.data !== undefined);
  const retry = () => {
    for (const request of requests) void request.refetch();
  };
  const [creating, setCreating] = useState(false);
  const agentList = agents.data?.agents ?? [];
  const scopeList = scopes.data?.scopes ?? [];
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
  const all = secrets.data?.secrets ?? [];
  const list = filterSecrets(all, {
    scopeIds,
    agentIds,
    q: search.q,
    needsValue: search.needsValue,
  });

  const tableRef = useRef<HTMLTableElement>(null);
  const sort = readListSort(search) ?? {
    key: "key" as const,
    direction: "asc" as const,
  };
  const ordered = useStableOrder({
    rows: list,
    getId: (secret) => secret.id,
    orderKey: JSON.stringify([
      search.q,
      search.scope,
      search.agent,
      search.needsValue,
      sort.key,
      sort.direction,
    ]),
    sort: (rows) =>
      rows.toSorted((a, b) => {
        const comparison =
          sort.key === "state"
            ? Number(a.valueSetAt !== null) - Number(b.valueSetAt !== null)
            : a.key.localeCompare(b.key);
        return (
          (sort.direction === "asc" ? comparison : -comparison) ||
          a.key.localeCompare(b.key)
        );
      }),
  });
  const pageSize = 20;
  const page = clampPage(search.page, list.length, pageSize);
  const options = recipientOptions({
    agents: agentList,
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

  return (
    <div className="space-y-6">
      <PageHeader
        title={t`Raw secrets`}
        count={all.length}
        actions={
          <Button
            disabled={secrets.data === undefined}
            onClick={() => {
              setCreating(true);
            }}
          >
            <PlusIcon aria-hidden />
            <Trans>New secret</Trans>
          </Button>
        }
      />
      <div className="space-y-4">
        <ListToolbar className="[&>search]:sm:max-w-none">
          <ListSearch
            id={searchId}
            value={search.q ?? ""}
            label={t`Search raw secrets`}
            placeholder={t`Search raw secrets`}
            onChange={(q) => {
              void navigate({
                search: { ...search, q: q || undefined, page: undefined },
              });
            }}
          />
          <MultiSelect
            label={t`Granted to`}
            options={options}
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
          <Button
            variant="ghost"
            aria-pressed={search.needsValue === true}
            onClick={() => {
              void navigate({
                search: {
                  ...search,
                  page: undefined,
                  needsValue: search.needsValue ? undefined : true,
                },
              });
            }}
          >
            <Trans>Needs value</Trans>
          </Button>
        </ListToolbar>
        {refreshError ? (
          <InlineError
            message={t`The secrets could not be refreshed.`}
            onRetry={retry}
            isRetrying={requests.some((request) => request.isFetching)}
          />
        ) : null}
        {secrets.isPending || agents.isPending || scopes.isPending ? (
          <SkeletonRows variant="table" label={t`Loading secrets…`} />
        ) : initialError ? (
          <ErrorState
            message={t`The secrets could not be loaded.`}
            onRetry={retry}
            isRetrying={requests.some((request) => request.isFetching)}
          />
        ) : list.length === 0 ? (
          <EmptyState
            title={
              all.length === 0 ? t`No secrets yet` : t`No matching secrets`
            }
            description={
              all.length === 0
                ? t`Create a secret, then add access for scopes or agents.`
                : t`Change the search or filters.`
            }
            action={
              all.length === 0 ? undefined : (
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigate({ search: {} });
                    document.getElementById(searchId)?.focus();
                  }}
                >
                  <Trans>Clear filters</Trans>
                </Button>
              )
            }
          />
        ) : (
          <div>
            <DataTable
              caption={t`Raw secrets`}
              rows={ordered.rows.slice((page - 1) * pageSize, page * pageSize)}
              getRowId={(row) => row.id}
              sort={sort}
              onSort={(key) => {
                void navigate({
                  search: {
                    ...search,
                    ...writeListSort(nextListSort(sort, key)),
                    page: undefined,
                  },
                });
              }}
              focusRef={tableRef}
              columns={[
                {
                  id: "key",
                  header: t`Secret`,
                  sortKey: "key",
                  keepOnMobile: true,
                  cell: (secret) => (
                    <PrimaryCell
                      link={{
                        to: "/settings/secrets/$secretId",
                        params: { secretId: secret.id },
                      }}
                      name={
                        <span className="font-mono text-xs" title={secret.key}>
                          {secret.key}
                        </span>
                      }
                      secondary={secondary(secret)}
                    />
                  ),
                },
                {
                  id: "access",
                  header: t`Access`,
                  className: "w-2/5",
                  cell: (secret) => (
                    <AccessCell secret={secret} scopes={scopeList} />
                  ),
                },
                {
                  id: "state",
                  header: t`State`,
                  sortKey: "state",
                  keepOnMobile: true,
                  className: "w-32",
                  cell: (secret) =>
                    secret.valueSetAt === null ? (
                      <StateIndicator state="attention">
                        <Trans>Needs value</Trans>
                      </StateIndicator>
                    ) : (
                      <StateIndicator state="quiet">
                        <Trans>Value set</Trans>
                      </StateIndicator>
                    ),
                },
              ]}
            />
            <TableFooter
              tableRef={tableRef}
              stale={ordered.stale}
              onResort={ordered.resort}
              page={page}
              pageSize={pageSize}
              total={list.length}
              onPage={(next) => {
                void navigate({ search: { ...search, page: next } });
              }}
            />
          </div>
        )}
      </div>
      {creating ? (
        <SecretDialog
          onSaved={(saved) => {
            void navigate({
              to: "/settings/secrets/$secretId",
              params: { secretId: saved.id },
            });
          }}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}
    </div>
  );

  function secondary(secret: SecretDto): string | undefined {
    if (secret.description !== "") return secret.description;
    const name = secret.declaredBy?.name;
    return name === undefined ? undefined : t`Declared by ${name}`;
  }
}

function AccessCell({
  secret,
  scopes,
}: {
  secret: SecretDto;
  scopes: Pick<ScopeDto, "id" | "color">[];
}) {
  const scopeGrants = secret.grants.filter(
    (grant) => grant.recipient.kind === "scope",
  );
  const agentCount = secret.grants.length - scopeGrants.length;
  if (secret.grants.length === 0)
    return (
      <span className="text-muted-foreground">
        <Trans>Nobody</Trans>
      </span>
    );
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {scopeGrants.map((grant) => (
        <span key={grant.id} className="inline-flex items-center gap-1.5">
          <ScopeDot
            color={
              scopes.find((scope) => scope.id === grant.recipient.id)?.color
            }
          />
          {grant.recipient.name}
        </span>
      ))}
      {agentCount === 0 ? null : (
        <span className="text-muted-foreground">
          <Plural value={agentCount} one="# agent" other="# agents" />
        </span>
      )}
    </span>
  );
}
