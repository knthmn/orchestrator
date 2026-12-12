import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MoreHorizontalIcon, TriangleAlertIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
    <section
      aria-labelledby="model-pools-heading"
      className="space-y-4 border-t pt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="model-pools-heading" className="text-heading">
          <Trans>Model pools</Trans>
        </h2>
        <Button
          variant="outline"
          disabled={!pools.isSuccess || !list.isSuccess}
          onClick={() => {
            setDialog({ kind: "new" });
          }}
        >
          <Trans>New pool</Trans>
        </Button>
      </div>
      {pools.isPending || list.isPending ? (
        <div role="status" aria-label={t`Loading pools…`} className="space-y-3">
          <div
            aria-hidden
            className="h-12 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none"
          />
          <div
            aria-hidden
            className="h-12 w-full animate-pulse rounded-md bg-muted motion-reduce:animate-none"
          />
        </div>
      ) : pools.isError || list.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <p>
            <Trans>The pools could not be loaded.</Trans>
          </p>
          <Button
            variant="outline"
            size="sm"
            isPending={pools.isFetching || list.isFetching}
            onClick={() => {
              void pools.refetch();
              void list.refetch();
            }}
          >
            <Trans>Retry</Trans>
          </Button>
        </div>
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
            <p className="text-sm text-muted-foreground">
              <Trans>No model pools. Use New pool to add one.</Trans>
            </p>
          ) : (
            <Table
              className="table-fixed"
              aria-labelledby="model-pools-heading"
            >
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" className="w-1/4">
                    <Trans>Pool</Trans>
                  </TableHead>
                  <TableHead scope="col">
                    <Trans>Models</Trans>
                  </TableHead>
                  <TableHead scope="col" className="hidden w-20 sm:table-cell">
                    <Trans>Agents</Trans>
                  </TableHead>
                  <TableHead scope="col" className="w-11">
                    <span className="sr-only">
                      <Trans>Actions</Trans>
                    </span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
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
              </TableBody>
            </Table>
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
    </section>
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
    <TableRow>
      <TableCell className="space-y-2 py-4 align-top">
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="max-w-full min-w-0 font-medium [overflow-wrap:anywhere]">
            {name}
          </span>
          {pool.isDefault ? (
            <p className="text-xs text-muted-foreground">
              <Trans>Default</Trans>
            </p>
          ) : null}
        </div>
        {pool.available ? null : (
          <p className="flex items-center gap-1 text-sm">
            <TriangleAlertIcon
              aria-hidden
              className="size-4 shrink-0 text-attention"
            />
            <Trans>No available model</Trans>
          </p>
        )}
      </TableCell>
      <TableCell className="py-4 align-top">
        {pool.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No models</Trans>
          </p>
        ) : (
          <ul className="space-y-2 text-sm">
            {pool.entries.map((entry, index) => (
              <li key={index} className="space-y-0.5 [overflow-wrap:anywhere]">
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
          <div
            role="alert"
            className="flex flex-wrap items-center gap-2 text-sm"
          >
            <p>
              <Trans>The pool could not be made the default.</Trans>
            </p>
            <Button
              variant="outline"
              size="sm"
              isPending={makeDefault.isPending}
              onClick={() => {
                makeDefault.mutate({ id: pool.id });
              }}
            >
              <Trans>Retry</Trans>
            </Button>
          </div>
        ) : null}
      </TableCell>
      <TableCell className="hidden py-4 align-top sm:table-cell">
        {agentCount}
      </TableCell>
      <TableCell className="py-4 text-end align-top">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="outline"
                size="icon"
                aria-label={t`Actions for ${name}`}
              />
            }
          >
            <MoreHorizontalIcon aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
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
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
}
