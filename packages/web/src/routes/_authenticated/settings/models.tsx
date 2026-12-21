import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import * as z from "zod";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { listSearchSchema } from "@/components/page/listSearch";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTab, TabsPanel } from "@/components/ui/tabs";
import {
  isOAuthConnectionKind,
  isProviderKeyConnectionKind,
  MODEL_CONNECTION_KINDS,
  type ModelConnectionDto,
  type ModelConnectionId,
  type ModelConnectionKind,
} from "@/definitions/modelConnection.defn";
import { orpc } from "@/lib/orpc";

import { AddConnectionMenu } from "./-models/AddConnectionMenu";
import { ClaudeCodeMissing } from "./-models/ClaudeCodeMissing";
import { kindLabel } from "./-models/connectionLabels";
import { ConnectionRow } from "./-models/ConnectionRow";
import { EndpointDialog } from "./-models/EndpointDialog";
import { ModelList } from "./-models/ModelList";
import { ModelPoolsSection } from "./-models/ModelPoolsSection";
import { PoolDialog } from "./-models/PoolDialog";
import { ProviderKeyDialog } from "./-models/ProviderKeyDialog";
import { RemoveConnectionDialog } from "./-models/RemoveConnectionDialog";
import { SubscriptionDialog } from "./-models/SubscriptionDialog";

const { q, page } = listSearchSchema(["name"]).shape;
const modelSearch = z.object({
  tab: z.literal("pools").optional().catch(undefined),
  q,
  page,
  poolQuery: q,
  poolPage: page,
});
type ModelSearch = z.infer<typeof modelSearch>;

export const Route = createFileRoute("/_authenticated/settings/models")({
  validateSearch: modelSearch,
  component: ModelSettingsRoute,
  staticData: { crumbs: staticCrumb(msg`Model providers`) },
});

const QUOTA_REFRESH_MS = 60_000;

type OpenDialog =
  | { kind: ModelConnectionKind; id: ModelConnectionId | undefined }
  | undefined;

function ModelSettingsRoute() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ModelSettingsPage
      search={search}
      onSearch={(next) => {
        void navigate({
          search: next,
          replace:
            search.tab === next.tab &&
            search.page === next.page &&
            search.poolPage === next.poolPage,
          resetScroll: false,
        });
      }}
    />
  );
}

export function ModelSettingsPage({
  search,
  onSearch,
}: {
  search: ModelSearch;
  onSearch: (next: ModelSearch) => void;
}) {
  const pools = useQuery(orpc.modelPools.list.queryOptions());
  const warningId = useId();
  const showPools = search.tab === "pools";
  const [creating, setCreating] = useState(false);
  const defaultUnavailable =
    pools.data !== undefined &&
    !pools.data.pools.some((pool) => pool.isDefault && pool.available);
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const quotas = useQuery({
    ...orpc.modelConnections.quotas.queryOptions(),
    refetchInterval: QUOTA_REFRESH_MS,
  });
  const quotaFor = new Map(
    (quotas.data?.quotas ?? []).map((quota) => [quota.connectionId, quota]),
  );
  const [dialog, setDialog] = useState<OpenDialog>();
  const { t, i18n } = useLingui();
  const [removing, setRemoving] = useState<ModelConnectionDto | undefined>();
  const [notice, setNotice] = useState("");
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const connections = list.data?.connections ?? [];
  const dialogConnection = connections.find(
    (connection) => connection.id === dialog?.id,
  );

  return (
    <div className="@container space-y-6">
      <PageHeader
        className="[&_h1]:max-sm:text-heading [&>div]:max-w-full @min-[21rem]:@max-[26rem]:[&>div:first-child]:basis-auto"
        title={<Trans>Model providers</Trans>}
        actions={
          showPools ? (
            <Button
              disabled={pools.data === undefined || list.data === undefined}
              onClick={() => {
                setCreating(true);
              }}
            >
              <Trans>New pool</Trans>
            </Button>
          ) : (
            <AddConnectionMenu
              triggerRef={addButtonRef}
              onAdd={(kind) => {
                setDialog({ kind, id: undefined });
              }}
            />
          )
        }
      />
      <Tabs
        value={showPools ? "pools" : "connections"}
        onValueChange={(tab) => {
          onSearch({ ...search, tab: tab === "pools" ? "pools" : undefined });
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-x-2 border-b">
          <TabsList
            aria-label={t`Model providers`}
            className="min-w-0 flex-wrap gap-2 border-0 sm:gap-3"
          >
            <TabsTab value="connections">
              <Trans>Connections</Trans> {list.data?.connections.length}
            </TabsTab>
            <TabsTab
              value="pools"
              aria-describedby={defaultUnavailable ? warningId : undefined}
            >
              <Trans>Model pools</Trans> {pools.data?.pools.length}
              {defaultUnavailable ? (
                <span
                  title={t`Default pool unavailable`}
                  className="size-2 rounded-full bg-attention"
                  aria-hidden
                />
              ) : null}
            </TabsTab>
          </TabsList>
          {defaultUnavailable ? (
            <span className="sr-only" id={warningId}>
              <Trans>Default pool unavailable</Trans>
            </span>
          ) : null}
          {!showPools && quotaFor.size > 0 ? (
            <Link
              to="/monitoring/plans"
              className="ms-auto inline-flex items-center gap-0.5 pb-2 text-xs hover:underline"
            >
              <Trans>Plan history</Trans>
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </Link>
          ) : null}
        </div>
        <TabsPanel value="connections">
          <p role="status" className="sr-only">
            {notice}
          </p>
          {list.data !== undefined &&
          !list.data.claudeCode.found &&
          connections.some(
            (item) => MODEL_CONNECTION_KINDS[item.kind].requiresClaudeCode,
          ) ? (
            <ClaudeCodeMissing />
          ) : null}
          {list.isError && list.data !== undefined ? (
            <InlineError
              message={<Trans>The connections could not be refreshed.</Trans>}
              onRetry={() => {
                void list.refetch();
              }}
              isRetrying={list.isFetching}
            />
          ) : null}
          {list.isPending ? (
            <SkeletonRows variant="prose" label={t`Loading connections…`} />
          ) : list.isError && list.data === undefined ? (
            <ErrorState
              message={<Trans>The connections could not be loaded.</Trans>}
              onRetry={() => {
                void list.refetch();
              }}
              isRetrying={list.isFetching}
            />
          ) : connections.length === 0 ? (
            <EmptyState
              title={<Trans>No provider is connected.</Trans>}
              description={
                <Trans>
                  Use Add connection to connect a subscription, coding plan, API
                  key or endpoint.
                </Trans>
              }
            />
          ) : (
            <>
              {quotas.isPending ? (
                <SkeletonRows
                  variant="prose"
                  rows={1}
                  label={t`Loading quotas…`}
                />
              ) : null}
              {quotas.isError ? (
                <InlineError
                  message={<Trans>The quotas could not be loaded.</Trans>}
                  onRetry={() => {
                    void quotas.refetch();
                  }}
                  isRetrying={quotas.isFetching}
                />
              ) : null}
              <ModelList
                items={connections}
                search={search}
                onSearch={({ q, page }) => {
                  onSearch({ ...search, q, page });
                }}
                placeholder={t`Search connections or providers`}
                matches={(connection, query) =>
                  [
                    connection.name,
                    kindLabel(i18n, connection.kind),
                    connection.kind,
                  ].some((term) => term.toLowerCase().includes(query))
                }
              >
                {(connection) => (
                  <ConnectionRow
                    key={connection.id}
                    connection={connection}
                    quota={quotaFor.get(connection.id)}
                    onEdit={() => {
                      setDialog({ kind: connection.kind, id: connection.id });
                    }}
                    onRemove={() => {
                      setNotice("");
                      setRemoving(connection);
                    }}
                  />
                )}
              </ModelList>
            </>
          )}
        </TabsPanel>
        <TabsPanel value="pools">
          <ModelPoolsSection
            search={{ q: search.poolQuery, page: search.poolPage }}
            onSearch={({ q, page }) => {
              onSearch({ ...search, poolQuery: q, poolPage: page });
            }}
          />
        </TabsPanel>
      </Tabs>
      {creating ? (
        <PoolDialog
          connections={connections}
          onClose={() => {
            setCreating(false);
          }}
        />
      ) : null}

      {dialog === undefined ? null : (
        <ConnectionDialog
          key={`${dialog.kind}:${dialog.id ?? "new"}`}
          dialog={dialog}
          connection={dialogConnection}
          onClose={() => {
            setDialog(undefined);
          }}
        />
      )}
      {removing === undefined ? null : (
        <RemoveConnectionDialog
          key={removing.id}
          connection={removing}
          onClose={() => {
            setRemoving(undefined);
          }}
          onRemoved={(name) => {
            setRemoving(undefined);
            setNotice(t`Removed ${name}.`);
            requestAnimationFrame(() => {
              addButtonRef.current?.focus();
            });
          }}
        />
      )}
    </div>
  );
}

function ConnectionDialog({
  dialog,
  connection,
  onClose,
}: {
  dialog: { kind: ModelConnectionKind; id: ModelConnectionId | undefined };
  connection: ModelConnectionDto | undefined;
  onClose: () => void;
}) {
  const kind = dialog.kind;
  switch (MODEL_CONNECTION_KINDS[kind].editor) {
    case "subscription":
      return isOAuthConnectionKind(kind) ? (
        <SubscriptionDialog
          kind={kind}
          connectionId={dialog.id}
          onClose={onClose}
        />
      ) : null;
    case "providerKey":
      return isProviderKeyConnectionKind(kind) ? (
        <ProviderKeyDialog
          kind={kind}
          connection={connection}
          onClose={onClose}
        />
      ) : null;
    case "endpoint":
      return <EndpointDialog connection={connection} onClose={onClose} />;
  }
}
