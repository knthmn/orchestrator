import { Trans, useLingui } from "@lingui/react/macro";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { AlertTriangleIcon } from "lucide-react";
import { useState } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
import { ActionsMenu } from "@/components/page/ActionsMenu";
import {
  DataTable,
  PrimaryCell,
  TableFooter,
} from "@/components/page/DataTable";
import { ConfirmDialog } from "@/components/page/FormDialog";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { ListSearch, ListToolbar } from "@/components/page/ListToolbar";
import { Section } from "@/components/page/Section";
import { ScopeDot } from "@/components/scope/ScopeDot";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { RelativeTime } from "@/components/ui/relative-time";
import { MultiSelect } from "@/components/ui/searchable-select";
import {
  type IntegrationObjectDto,
  OBJECT_OWNERS_PAGE_SIZE,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

export function ObjectOwners({ integrationId }: { integrationId: string }) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [scopeIds, setScopeIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [removing, setRemoving] = useState<IntegrationObjectDto>();
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const objects = useQuery({
    ...orpc.integrations.objects.queryOptions({
      input: { integrationId, page, search: search.trim(), scopeIds },
    }),
    placeholderData: keepPreviousData,
  });
  const remove = useMutation(
    orpc.integrations.removeObject.mutationOptions({
      onSuccess: async () => {
        setRemoving(undefined);
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.objects.key(),
        });
      },
    }),
  );
  const scopeList = scopes.data?.scopes ?? [];
  const filtered = search.trim() !== "" || scopeIds.length > 0;
  const data = objects.data;

  return (
    <Section title={<Trans>Object owners</Trans>} count={data?.total}>
      <p className="mb-3 max-w-prose text-sm text-muted-foreground">
        <Trans>
          Events on an object and the objects inside it wake its owner. Other
          events wake the event agent.
        </Trans>
      </p>
      {data === undefined && !filtered && objects.isError ? (
        <ErrorState
          message={t`The object owners could not be loaded.`}
          onRetry={() => void objects.refetch()}
          isRetrying={objects.isFetching}
        />
      ) : data === undefined ? (
        <SkeletonRows label={t`Loading object owners`} rows={3} />
      ) : data.total === 0 && !filtered ? (
        <EmptyState
          title={<Trans>No owners.</Trans>}
          description={<Trans>Events wake the event agent.</Trans>}
        />
      ) : (
        <div className="@container space-y-3">
          <ListToolbar>
            <ListSearch
              label={t`Search objects`}
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
            />
            <MultiSelect
              label={t`Owner's scope`}
              options={scopeList.map((scope) => ({
                value: scope.id,
                label: scope.name,
                leading: <ScopeDot color={scope.color} />,
              }))}
              value={scopeIds}
              onValueChange={(value) => {
                setScopeIds(value);
                setPage(1);
              }}
            />
          </ListToolbar>
          {objects.isError ? (
            <InlineError
              message={t`The object owners could not be refreshed.`}
              onRetry={() => void objects.refetch()}
              isRetrying={objects.isFetching}
            />
          ) : null}
          {data.total === 0 ? (
            <EmptyState
              title={<Trans>No matching owners.</Trans>}
              description={<Trans>Change the search or scope filter.</Trans>}
            />
          ) : (
            <>
              <DataTable
                caption={t`Object owners`}
                rows={data.objects}
                getRowId={(row) => row.objectRef}
                columns={[
                  {
                    id: "object",
                    header: t`Object`,
                    keepOnMobile: true,
                    className: "w-[34%]",
                    cell: (row) => (
                      <span className="font-mono text-xs [overflow-wrap:anywhere]">
                        {row.objectRef}
                      </span>
                    ),
                  },
                  {
                    id: "owner",
                    header: t`Owner`,
                    keepOnMobile: true,
                    cell: (row) => (
                      <OwnerCell
                        row={row}
                        scope={scopeList.find(
                          (scope) => scope.id === row.owner.scopeId,
                        )}
                      />
                    ),
                  },
                  {
                    id: "since",
                    header: t`Since`,
                    visibleFrom: "lg",
                    className: "w-[18%]",
                    cell: (row) => (
                      <span className="text-xs text-muted-foreground">
                        <RelativeTime date={row.ownedAt} />
                      </span>
                    ),
                  },
                  {
                    id: "actions",
                    header: (
                      <span className="sr-only">
                        <Trans>Actions</Trans>
                      </span>
                    ),
                    keepOnMobile: true,
                    align: "end",
                    className: "w-12",
                    cell: (row) => {
                      const ref = row.objectRef;
                      return (
                        <ActionsMenu label={t`Actions for ${ref}`}>
                          <DropdownMenuItem
                            variant="destructive"
                            onClick={() => {
                              remove.reset();
                              setRemoving(row);
                            }}
                          >
                            <Trans>Remove owner</Trans>
                          </DropdownMenuItem>
                        </ActionsMenu>
                      );
                    },
                  },
                ]}
              />
              <TableFooter
                page={page}
                pageSize={OBJECT_OWNERS_PAGE_SIZE}
                total={data.total}
                onPage={setPage}
              />
            </>
          )}
        </div>
      )}
      {removing === undefined ? null : (
        <RemoveOwnerDialog
          row={removing}
          isPending={remove.isPending}
          failed={remove.isError}
          onConfirm={() => {
            remove.mutate({ integrationId, objectRef: removing.objectRef });
          }}
          onClose={() => {
            setRemoving(undefined);
          }}
        />
      )}
    </Section>
  );
}

function RemoveOwnerDialog({
  row,
  isPending,
  failed,
  onConfirm,
  onClose,
}: {
  row: IntegrationObjectDto;
  isPending: boolean;
  failed: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const ref = row.objectRef;
  const owner = row.owner.name;
  return (
    <ConfirmDialog
      title={
        <span className="break-all">
          <Trans>Remove the owner of {ref}?</Trans>
        </span>
      }
      description={t`${owner} stops receiving its events. They go to the connection's fallback agent until an agent claims the object again.`}
      confirmLabel={t`Remove owner`}
      isPending={isPending}
      error={failed ? t`The owner could not be removed. Try again.` : undefined}
      onConfirm={onConfirm}
      onClose={() => {
        if (!isPending) onClose();
      }}
    />
  );
}

function OwnerCell({
  row,
  scope,
}: {
  row: IntegrationObjectDto;
  scope: Pick<ScopeDto, "name" | "color"> | undefined;
}) {
  return (
    <PrimaryCell
      name={row.owner.name}
      secondary={
        row.skipped ? (
          <span className="inline-flex items-center gap-1 text-attention">
            <AlertTriangleIcon aria-hidden className="size-3.5" />
            {row.owner.archived ? (
              <Trans>Archived, skipped</Trans>
            ) : (
              <Trans>No grant, skipped</Trans>
            )}
          </span>
        ) : (
          scope?.name
        )
      }
      leading={
        <AgentAvatar kind={row.owner.kind} color={scope?.color} size={24} />
      }
      link={{ to: "/agents/$agentId", params: { agentId: row.owner.id } }}
    />
  );
}
