import { Trans } from "@lingui/react/macro";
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
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

export function DeleteScopeDialog({
  scope,
  onClose,
  onDeleted,
}: {
  scope: ScopeDto;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const name = scope.name;
  const remove = useMutation(
    orpc.scopes.delete.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
        onDeleted(name);
      },
    }),
  );
  const notEmpty =
    remove.isError &&
    isDefinedError(remove.error) &&
    remove.error.code === "SCOPE_NOT_EMPTY";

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
            <Trans>
              Only an empty scope can be deleted: without scopes below it,
              agents (archived ones included), secrets, skills, triggers,
              integrations or memory entries.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {notEmpty ? (
              <Trans>
                The scope is not empty. Move its agents, secrets, skills and
                memory entries, delete its triggers and integrations, and delete
                the scopes below it first.
              </Trans>
            ) : (
              <Trans>It could not be deleted. Try again.</Trans>
            )}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep it</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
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
