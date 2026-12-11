import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import type { ModelPoolDto } from "@/definitions/modelPool.defn";
import { orpc } from "@/lib/orpc";

import { DeletePoolDialog } from "./DeletePoolDialog";
import { PoolDialog } from "./PoolDialog";
import { usePoolEntryLabels } from "./poolLabels";

type OpenDialog =
  | { kind: "new" }
  | { kind: "edit" | "delete"; pool: ModelPoolDto }
  | undefined;

export function ModelPoolsSection() {
  const { t } = useLingui();
  const pools = useQuery(orpc.modelPools.list.queryOptions());
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const [dialog, setDialog] = useState<OpenDialog>();
  const connections = list.data?.connections ?? [];
  const close = () => {
    setDialog(undefined);
  };

  return (
    <Section
      title={<Trans>Model pools</Trans>}
      count={pools.data?.pools.length}
      action={
        <ActionsMenu label={t`Model pool actions`}>
          <DropdownMenuItem
            disabled={!pools.isSuccess || !list.isSuccess}
            onClick={() => {
              setDialog({ kind: "new" });
            }}
          >
            <Trans>New pool</Trans>
          </DropdownMenuItem>
        </ActionsMenu>
      }
    >
      {pools.isPending || list.isPending ? (
        <SkeletonRows label={t`Loading pools…`} />
      ) : pools.isError || list.isError ? (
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
          {!pools.data.pools.some(
            (pool) => pool.isDefault && pool.available,
          ) ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-2 border-b py-3 text-sm"
            >
              <TriangleAlertIcon
                aria-hidden
                className="size-4 shrink-0 text-attention"
              />
              <span>
                <Trans>
                  No usable default pool. Edit the default pool or make an
                  available pool the default.
                </Trans>
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const pool = pools.data.pools.find((item) => item.isDefault);
                  setDialog(
                    pool === undefined
                      ? { kind: "new" }
                      : { kind: "edit", pool },
                  );
                }}
              >
                <Trans>Configure default</Trans>
              </Button>
            </div>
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
            <ul className="divide-y border-y">
              {pools.data.pools.map((pool) => (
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
              ))}
            </ul>
          )}
        </>
      )}
      {dialog?.kind === "new" ? (
        <PoolDialog connections={connections} onClose={close} />
      ) : null}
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
    </Section>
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
  const { t } = useLingui();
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
  const name = pool.name;
  const agentCount = pool.agentCount;

  return (
    <li className="flex items-start justify-between gap-3 py-4">
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="font-medium break-words">{name}</span>
          {pool.isDefault ? (
            <p className="text-xs text-muted-foreground">
              <Trans>Default</Trans>
            </p>
          ) : null}
        </div>
        {pool.available ? null : (
          <p className="flex items-center gap-1 text-sm">
            <TriangleAlertIcon aria-hidden className="size-4 text-attention" />
            <Trans>No available model</Trans>
          </p>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">
          <Trans>Agents: {agentCount}</Trans>
        </p>
        {pool.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No models</Trans>
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {pool.entries.map((entry, index) => (
              <li key={index} className="space-y-0.5 break-words">
                <p>{modelName(entry)}</p>
                <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <div>
                    <dt className="inline">
                      <Trans>Connection</Trans>:{" "}
                    </dt>
                    <dd className="inline">{targetName(entry.target)}</dd>
                  </div>
                  <div>
                    <dt className="inline">
                      <Trans>Thinking level</Trans>:{" "}
                    </dt>
                    <dd className="inline">
                      {thinkingLevelName(entry.thinkingLevel)}
                    </dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        )}
        {makeDefault.isError ? (
          <ErrorState
            message={<Trans>The pool could not be made the default.</Trans>}
            onRetry={() => {
              makeDefault.mutate({ id: pool.id });
            }}
            isRetrying={makeDefault.isPending}
          />
        ) : null}
      </div>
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
    </li>
  );
}
