import { Plural, Trans } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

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
import type { ModelPoolDto } from "@/definitions/modelPool.defn";
import { orpc } from "@/lib/orpc";

export function DeletePoolDialog({
  pool,
  onClose,
}: {
  pool: ModelPoolDto;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation(
    orpc.modelPools.remove.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(orpc.modelPools.list.queryKey(), data);
        onClose();
      },
      onError: () =>
        queryClient.invalidateQueries({
          queryKey: orpc.modelPools.list.queryKey(),
        }),
    }),
  );
  const name = pool.name;
  const notFound =
    remove.error !== null &&
    isDefinedError(remove.error) &&
    remove.error.code === "POOL_NOT_FOUND";
  const isDefault =
    remove.error !== null &&
    isDefinedError(remove.error) &&
    remove.error.code === "POOL_IS_DEFAULT";
  const inUse =
    remove.error !== null &&
    isDefinedError(remove.error) &&
    remove.error.code === "POOL_IN_USE"
      ? remove.error.data.agents
      : pool.agentCount;

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !remove.isPending) onClose();
      }}
    >
      <AlertDialogContent>
        {inUse > 0 ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <Trans>{name} cannot be deleted</Trans>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <Plural
                  value={inUse}
                  one="# agent uses this pool. Move it to another pool on its agent page first."
                  other="# agents use this pool. Move them to another pool on their agent pages first."
                />
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>
                <Trans>Close</Trans>
              </AlertDialogCancel>
            </AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <Trans>Delete {name}?</Trans>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <Trans>No agent uses this pool.</Trans>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {remove.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {notFound ? (
                  <Trans>This pool was already deleted.</Trans>
                ) : isDefault ? (
                  <Trans>
                    This pool is now the default. Make another pool the default
                    first.
                  </Trans>
                ) : (
                  <Trans>The pool could not be deleted. Try again.</Trans>
                )}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={remove.isPending}>
                <Trans>Keep pool</Trans>
              </AlertDialogCancel>
              <Button
                variant="destructive"
                isPending={remove.isPending}
                disabled={isDefault || notFound}
                onClick={() => {
                  remove.mutate({ id: pool.id });
                }}
              >
                <Trans>Delete pool</Trans>
              </Button>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
