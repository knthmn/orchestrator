import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ActionsMenu } from "@/components/page/ActionsMenu";
import { Fact, Facts } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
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
  const defaultPool = pools.data?.pools.find((pool) => pool.isDefault);
  const close = () => {
    setDialog(undefined);
  };

  return (
    <Section
      className="pt-0"
      title={<Trans>Model pools</Trans>}
      count={pools.data?.pools.length}
      action={
        <ActionsMenu label={t`Model pool actions`}>
          <DropdownMenuItem
            disabled={pools.data === undefined || list.data === undefined}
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
          {!pools.data.pools.some(
            (pool) => pool.isDefault && pool.available,
          ) ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t py-3"
            >
              <StateIndicator state="attention">
                {defaultPool === undefined ? (
                  <Trans>No default pool</Trans>
                ) : (
                  <Trans>Default pool unavailable</Trans>
                )}
              </StateIndicator>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDialog(
                    defaultPool === undefined
                      ? { kind: "new" }
                      : { kind: "edit", pool: defaultPool },
                  );
                }}
              >
                {defaultPool === undefined ? (
                  <Trans>Create default pool</Trans>
                ) : (
                  <Trans>Edit default pool</Trans>
                )}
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
    <li className="@container relative py-5">
      <div className="min-w-0 space-y-4">
        <div className="space-y-1 pe-12">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-medium break-words">{name}</span>
            {pool.isDefault &&
            name.trim().toLocaleLowerCase() !==
              t`Default`.toLocaleLowerCase() ? (
              <span className="text-xs text-muted-foreground">
                <Trans>Default pool</Trans>
              </span>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            <Trans>Agents: {agentCount}</Trans>
          </p>
          {pool.available ? null : (
            <StateIndicator state="attention">
              <Trans>No available model</Trans>
            </StateIndicator>
          )}
        </div>
        {pool.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No models</Trans>
          </p>
        ) : (
          <ul className="divide-y">
            {pool.entries.map((entry, index) => (
              <li key={index} className="py-3 first:pt-0 last:pb-0">
                <Facts className="grid-cols-2 gap-x-6 gap-y-2 sm:grid @xl:grid-cols-3 [&>div:first-child]:col-span-2 @xl:[&>div:first-child]:col-span-1">
                  <Fact label={<Trans>Model</Trans>}>{modelName(entry)}</Fact>
                  <Fact label={<Trans>Connection</Trans>}>
                    {targetName(entry.target)}
                  </Fact>
                  <Fact label={<Trans>Thinking level</Trans>}>
                    {thinkingLevelName(entry.thinkingLevel)}
                  </Fact>
                </Facts>
              </li>
            ))}
          </ul>
        )}
        {makeDefault.isError ? (
          <InlineError
            message={<Trans>The pool could not be made the default.</Trans>}
            onRetry={() => {
              makeDefault.mutate({ id: pool.id });
            }}
            isRetrying={makeDefault.isPending}
          />
        ) : null}
      </div>
      <div className="absolute end-0 top-4">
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
    </li>
  );
}
