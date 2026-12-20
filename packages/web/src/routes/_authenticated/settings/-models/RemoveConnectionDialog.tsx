import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { InlineError, SkeletonRows } from "@/components/page/ListStates";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  MODEL_CONNECTION_KINDS,
  MODEL_SUPPLIERS,
  type ModelConnectionDto,
} from "@/definitions/modelConnection.defn";
import type { ModelPoolDto, PoolEntry } from "@/definitions/modelPool.defn";
import { orpc } from "@/lib/orpc";

import { ModelList, type ModelListProps } from "./ModelList";
import { usePoolEntryLabels } from "./poolLabels";

interface PoolImpact {
  pool: ModelPoolDto;
  removed: PoolEntry[];
  supplier: PoolEntry[];
  kept: PoolEntry[];
}

function poolImpacts(
  connection: ModelConnectionDto,
  pools: readonly ModelPoolDto[],
): PoolImpact[] {
  const supplier = MODEL_CONNECTION_KINDS[connection.kind].supplier;
  return pools.flatMap((pool) => {
    const impact: PoolImpact = { pool, removed: [], supplier: [], kept: [] };
    for (const entry of pool.entries) {
      const target = entry.target;
      if (target.kind === "connection" && target.connectionId === connection.id)
        impact.removed.push(entry);
      else if (target.kind === "supplier" && target.supplier === supplier)
        impact.supplier.push(entry);
      else impact.kept.push(entry);
    }
    return impact.removed.length === 0 && impact.supplier.length === 0
      ? []
      : [impact];
  });
}

export function RemoveConnectionDialog({
  connection,
  onClose,
  onRemoved,
}: {
  connection: ModelConnectionDto;
  onClose: () => void;
  onRemoved: (name: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState<ModelListProps["search"]>({});
  const pools = useQuery(orpc.modelPools.list.queryOptions());
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const name = connection.name;
  const remove = useMutation(
    orpc.modelConnections.remove.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
        void queryClient.invalidateQueries({
          queryKey: orpc.modelPools.list.queryKey(),
        });
        onRemoved(name);
      },
    }),
  );
  const loaded =
    pools.isError ||
    list.isError ||
    pools.data === undefined ||
    list.data === undefined
      ? undefined
      : { pools: pools.data.pools, connections: list.data.connections };
  const impacts =
    loaded === undefined ? undefined : poolImpacts(connection, loaded.pools);
  const count = impacts?.length ?? 0;

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Remove {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {impacts === undefined ? (
              <Trans>Removing {name} deletes its credentials.</Trans>
            ) : count === 0 ? (
              <Trans>
                Removing {name} deletes its credentials. No model pool uses it.
              </Trans>
            ) : (
              <Plural
                value={count}
                one={`Removing ${name} deletes its credentials and changes # model pool.`}
                other={`Removing ${name} deletes its credentials and changes # model pools.`}
              />
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {pools.isPending || list.isPending ? (
          <SkeletonRows rows={1} variant="prose" label={t`Loading pools…`} />
        ) : loaded === undefined || impacts === undefined ? (
          <InlineError
            message={
              <Trans>
                The pools could not be loaded, so the changes to them are
                unknown.
              </Trans>
            }
            onRetry={() => {
              void pools.refetch();
              void list.refetch();
            }}
            isRetrying={pools.isFetching || list.isFetching}
          />
        ) : count === 0 ? null : (
          <AlertDialogBody className="space-y-3">
            <ModelList
              items={impacts}
              search={search}
              onSearch={setSearch}
              placeholder={t`Search changed pools`}
              matches={(impact, query) =>
                impact.pool.name.toLowerCase().includes(query)
              }
            >
              {(impact) => (
                <li
                  key={impact.pool.id}
                  className="space-y-1 py-3 text-sm [overflow-wrap:anywhere] first:pt-0"
                >
                  <ImpactText
                    connection={connection}
                    connections={loaded.connections}
                    impact={impact}
                  />
                </li>
              )}
            </ModelList>
          </AlertDialogBody>
        )}
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The connection could not be removed. Try again.</Trans>
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={pools.isPending || list.isPending}
            isPending={remove.isPending}
            onClick={() => {
              remove.mutate({ id: connection.id });
            }}
          >
            <Trans>Remove connection</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ImpactText({
  connection,
  connections,
  impact,
}: {
  connection: ModelConnectionDto;
  connections: readonly ModelConnectionDto[];
  impact: PoolImpact;
}) {
  const { i18n } = useLingui();
  const { modelName } = usePoolEntryLabels(connections);
  const names = (entries: readonly PoolEntry[]) =>
    new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format([
      ...new Set(entries.map(modelName)),
    ]);
  const pool = impact.pool.name;
  const supplier = MODEL_CONNECTION_KINDS[connection.kind].supplier;
  const brand = MODEL_SUPPLIERS[supplier].brand;
  const othersLeft = connections.some(
    (item) =>
      item.id !== connection.id &&
      MODEL_CONNECTION_KINDS[item.kind].supplier === supplier,
  );
  const removed = names(impact.removed);
  const matched = names(impact.supplier);
  const kept = names(impact.kept);

  return (
    <>
      {impact.removed.length === 0 ? null : (
        <p>
          <Trans>
            Removes {removed} from the {pool} pool.
          </Trans>
        </p>
      )}
      {impact.supplier.length === 0 ? null : (
        <p>
          {othersLeft ? (
            <Trans>
              In the {pool} pool, {matched} on any {brand} connection stays but
              can match fewer connections.
            </Trans>
          ) : (
            <Trans>
              In the {pool} pool, {matched} on any {brand} connection stays but
              matches no connection.
            </Trans>
          )}
        </p>
      )}
      {impact.removed.length === 0 ? null : impact.kept.length > 0 ? (
        <p className="text-muted-foreground">
          <Trans>
            {pool} keeps {kept}.
          </Trans>
        </p>
      ) : impact.supplier.length === 0 ? (
        <p className="text-muted-foreground">
          <Trans>{pool} has no models left.</Trans>
        </p>
      ) : null}
    </>
  );
}
