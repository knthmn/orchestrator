import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

type Blocker = {
  label: string;
  count: number;
  link: (count: ReactNode, onClick: () => void) => ReactNode;
};

const countClass = "tabular-nums underline underline-offset-4";

export function DeleteScopeDialog({
  scope,
  scopes,
  onClose,
  onDeleted,
}: {
  scope: ScopeDto;
  scopes: ScopeDto[];
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const name = scope.name;
  const contents = useQuery({
    ...orpc.scopes.contents.queryOptions(),
    refetchOnMount: "always",
  });
  const remove = useMutation(
    orpc.scopes.delete.mutationOptions({
      onSuccess: async () => {
        onDeleted(name);
        await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
      },
    }),
  );
  const notEmpty =
    remove.isError &&
    isDefinedError(remove.error) &&
    remove.error.code === "SCOPE_NOT_EMPTY";
  const counts = contents.data?.scopes.find(
    (item) => item.scopeId === scope.id,
  );
  const slug = scope.slug;
  const below = scopes.filter((item) => item.parentId === scope.id).length;
  const memory =
    counts === undefined
      ? 0
      : Object.values(counts.memory).reduce((sum, value) => sum + value, 0);
  const candidates: Blocker[] = [
    {
      label: t`Scopes below`,
      count: below,
      link: (count) => <span className="tabular-nums">{count}</span>,
    },
    {
      label: t`Agents, archived ones included`,
      count: counts?.agents ?? 0,
      link: (count, onClick) => (
        <Link
          to="/scopes/$scope"
          params={{ scope: slug }}
          search={{ archived: true }}
          hash="scope-agents"
          className={countClass}
          onClick={onClick}
        >
          {count}
        </Link>
      ),
    },
    {
      label: t`Secrets`,
      count: counts?.secrets ?? 0,
      link: (count, onClick) => (
        <Link
          to="/settings/secrets"
          search={{ scope: slug }}
          className={countClass}
          onClick={onClick}
        >
          {count}
        </Link>
      ),
    },
    {
      label: t`Skills`,
      count: counts?.skills ?? 0,
      link: (count, onClick) => (
        <Link
          to="/skills"
          search={{ scope: slug }}
          className={countClass}
          onClick={onClick}
        >
          {count}
        </Link>
      ),
    },
    {
      label: t`Memory entries`,
      count: memory,
      link: (count, onClick) => (
        <Link
          to="/memory"
          search={{ scope: slug }}
          className={countClass}
          onClick={onClick}
        >
          {count}
        </Link>
      ),
    },
    {
      label: t`Triggers`,
      count: counts?.triggers ?? 0,
      link: (count, onClick) => (
        <Link
          to="/triggers"
          search={{ scope: slug }}
          className={countClass}
          onClick={onClick}
        >
          {count}
        </Link>
      ),
    },
    {
      label: t`Integrations`,
      count: counts?.integrations ?? 0,
      link: (count, onClick) => (
        <Link
          to="/settings/integrations"
          search={{ scope: slug }}
          className={countClass}
          onClick={onClick}
        >
          {count}
        </Link>
      ),
    },
  ];
  const blockers = candidates.filter((item) => item.count > 0);
  const known =
    counts !== undefined && !contents.isFetching && !contents.isError;
  const blocked = blockers.length > 0;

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
            <Trans>Delete the scope {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {blocked ? (
              <Trans>
                Only an empty scope can be deleted. Move or delete these first:
              </Trans>
            ) : known ? (
              <Trans>The scope is empty. Deleting it cannot be undone.</Trans>
            ) : null}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {contents.isError ? (
          <ErrorState
            message={
              <Trans>
                The contents of the scope could not be loaded. Only an empty
                scope can be deleted.
              </Trans>
            }
            onRetry={() => {
              void contents.refetch();
            }}
            isRetrying={contents.isFetching}
          />
        ) : !known ? (
          <SkeletonRows label={t`Checking what the scope holds`} rows={2} />
        ) : null}
        {blocked ? (
          <ul className="space-y-1 text-sm">
            {blockers.map((blocker) => (
              <li key={blocker.label} className="flex justify-between gap-4">
                <span>{blocker.label}</span>
                {blocker.link(blocker.count, onClose)}
              </li>
            ))}
          </ul>
        ) : null}
        {remove.isError ? (
          <ErrorState
            onRetry={() => {
              if (notEmpty) {
                void contents.refetch();
                remove.reset();
              } else remove.mutate({ scopeId: scope.id });
            }}
            isRetrying={contents.isFetching || remove.isPending}
            message={
              notEmpty ? (
                <Trans>
                  The scope is not empty. Move its agents, secrets, skills and
                  memory entries, delete its triggers and integrations, and
                  delete the scopes below it first.
                </Trans>
              ) : (
                <Trans>The scope could not be deleted.</Trans>
              )
            }
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep it</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            disabled={blocked || !known}
            isPending={remove.isPending}
            onClick={() => {
              remove.mutate({ scopeId: scope.id });
            }}
          >
            <Trans>Delete scope</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
