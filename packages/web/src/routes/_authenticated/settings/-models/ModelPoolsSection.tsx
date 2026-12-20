import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  MODEL_CONNECTION_KINDS,
  type ModelConnectionDto,
} from "@/definitions/modelConnection.defn";
import type { ModelPoolDto } from "@/definitions/modelPool.defn";
import { orpc } from "@/lib/orpc";

import { DeletePoolDialog } from "./DeletePoolDialog";
import { ModelDisclosure } from "./ModelDisclosure";
import { ModelList, type ModelListProps } from "./ModelList";
import { PoolDialog } from "./PoolDialog";
import { usePoolEntryLabels } from "./poolLabels";
import { ProviderIcon } from "./ProviderIcon";

type OpenDialog = { kind: "edit" | "delete"; pool: ModelPoolDto } | undefined;

export function ModelPoolsSection({ search, onSearch }: ModelListProps) {
  const { t } = useLingui();
  const pools = useQuery({
    ...orpc.modelPools.list.queryOptions(),
    refetchOnMount: false,
  });
  const list = useQuery({
    ...orpc.modelConnections.list.queryOptions(),
    refetchOnMount: false,
  });
  const [dialog, setDialog] = useState<OpenDialog>();
  const connections = list.data?.connections ?? [];
  const { modelName } = usePoolEntryLabels(connections);
  const close = () => {
    setDialog(undefined);
  };

  return (
    <>
      {pools.isPending || list.isPending ? (
        <SkeletonRows variant="prose" label={t`Loading pools…`} />
      ) : pools.data === undefined || list.data === undefined ? (
        <ErrorState
          message={<Trans>The pools could not be loaded.</Trans>}
          onRetry={() => {
            void pools.refetch();
            void list.refetch();
          }}
          isRetrying={pools.isFetching || list.isFetching}
        />
      ) : (
        <>
          {pools.isError || list.isError ? (
            <InlineError
              message={<Trans>The pools could not be refreshed.</Trans>}
              onRetry={() => {
                void pools.refetch();
                void list.refetch();
              }}
              isRetrying={pools.isFetching || list.isFetching}
            />
          ) : null}
          {pools.data.pools.length === 0 ? (
            <EmptyState
              title={<Trans>No model pools</Trans>}
              description={
                <Trans>
                  Create a pool to choose the models agents can use.
                </Trans>
              }
            />
          ) : (
            <ModelList
              items={pools.data.pools.toSorted(
                (a, b) => Number(b.isDefault) - Number(a.isDefault),
              )}
              search={search}
              onSearch={onSearch}
              placeholder={t`Search pools or models`}
              matches={(pool, query) =>
                pool.name.toLowerCase().includes(query) ||
                (pool.isDefault &&
                  t`Default pool`.toLowerCase().includes(query)) ||
                pool.entries.some(
                  (entry) =>
                    entry.modelId.toLowerCase().includes(query) ||
                    modelName(entry).toLowerCase().includes(query),
                )
              }
            >
              {(pool) => (
                <PoolRow
                  key={pool.id}
                  pool={pool}
                  connections={connections}
                  onEdit={() => {
                    setDialog({ kind: "edit", pool });
                  }}
                  onDelete={() => {
                    setDialog({ kind: "delete", pool });
                  }}
                />
              )}
            </ModelList>
          )}
        </>
      )}
      {dialog?.kind === "edit" ? (
        <PoolDialog
          key={dialog.pool.id}
          pool={dialog.pool}
          connections={connections}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeletePoolDialog
          key={dialog.pool.id}
          pool={dialog.pool}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function PoolRow({
  pool,
  connections,
  onEdit,
  onDelete,
}: {
  pool: ModelPoolDto;
  connections: readonly ModelConnectionDto[];
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const { targetName, modelName, thinkingLevelName } =
    usePoolEntryLabels(connections);
  const makeDefault = useMutation(
    orpc.modelPools.makeDefault.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(orpc.modelPools.list.queryKey(), data);
      },
    }),
  );
  const [expanded, setExpanded] = useState(false);
  const { name, agentCount, entries } = pool;
  const models = [...new Set(entries.map(modelName))];
  const summary = new Intl.ListFormat(i18n.locale, {
    type: "unit",
    style: "short",
  }).format(models.slice(0, 2));
  const remaining = models.length - 2;

  return (
    <li className="@container py-4 text-sm tabular-nums">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @xl:grid-cols-[minmax(0,34%)_1fr_auto]">
        <ModelDisclosure
          pool
          name={name}
          expanded={expanded}
          onToggle={() => {
            setExpanded((current) => !current);
          }}
        >
          {pool.isDefault ? (
            agentCount > 0 ? (
              <Plural
                value={agentCount}
                one="Default pool, # agent"
                other="Default pool, # agents"
              />
            ) : (
              <Trans>Default pool</Trans>
            )
          ) : agentCount > 0 ? (
            <Plural value={agentCount} one="# agent" other="# agents" />
          ) : null}
        </ModelDisclosure>
        <div className="@xl:col-start-3">
          <ActionsMenu label={t`Actions for ${name}`}>
            <DropdownMenuItem onClick={onEdit}>
              <Trans>Edit</Trans>
            </DropdownMenuItem>
            {pool.isDefault ? null : (
              <DropdownMenuItem
                disabled={makeDefault.isPending}
                onClick={() => {
                  makeDefault.mutate({ id: pool.id });
                }}
              >
                <Trans>Make default</Trans>
              </DropdownMenuItem>
            )}
            {pool.isDefault ? null : (
              <DropdownMenuItem variant="destructive" onClick={onDelete}>
                <Trans>Delete</Trans>
              </DropdownMenuItem>
            )}
          </ActionsMenu>
        </div>
        <div className="col-span-2 min-w-0 ps-5 empty:hidden @xl:col-span-1 @xl:col-start-2 @xl:row-start-1 @xl:ps-0">
          {!pool.available ? (
            <span className="flex items-center gap-1.5 text-attention">
              <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
              <Trans>No available model</Trans>
            </span>
          ) : !expanded ? (
            <div className="flex items-baseline gap-2 text-muted-foreground">
              <span className="truncate" title={summary}>
                {summary}
              </span>
              {remaining > 0 ? (
                <span className="shrink-0 text-xs">
                  <Trans>and {remaining} more</Trans>
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {expanded ? (
        <div className="ms-5 mt-2 border-s ps-4">
          {entries.length === 0 ? (
            <p className="text-muted-foreground">
              <Trans>No models</Trans>
            </p>
          ) : (
            <ul className="space-y-3">
              {entries.map((entry, index) => {
                const { target } = entry;
                const connection =
                  target.kind === "connection"
                    ? connections.find(
                        (item) => item.id === target.connectionId,
                      )
                    : undefined;
                const supplier =
                  target.kind === "supplier"
                    ? target.supplier
                    : connection
                      ? MODEL_CONNECTION_KINDS[connection.kind].supplier
                      : undefined;
                const model = modelName(entry);
                const label = targetName(target);
                return (
                  <li
                    key={index}
                    className="grid gap-x-4 gap-y-1 @xl:grid-cols-[1fr_40%]"
                  >
                    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                      <span
                        className="font-medium [overflow-wrap:anywhere]"
                        title={model}
                      >
                        {model}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {thinkingLevelName(entry.thinkingLevel)}
                      </span>
                    </div>
                    <span className="flex min-w-0 items-center gap-2 text-xs">
                      {supplier !== undefined ? (
                        <ProviderIcon supplier={supplier} />
                      ) : null}
                      <span
                        className="[overflow-wrap:anywhere] text-muted-foreground"
                        title={label}
                      >
                        {label}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
      {makeDefault.isError ? (
        <InlineError
          message={<Trans>The pool could not be made the default.</Trans>}
          onRetry={() => {
            makeDefault.mutate({ id: pool.id });
          }}
          isRetrying={makeDefault.isPending}
        />
      ) : null}
    </li>
  );
}
