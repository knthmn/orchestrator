import { Trans } from "@lingui/react/macro";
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
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import { orpc } from "@/lib/orpc";

export function RemoveConnectionDialog({
  connection,
  onClose,
  onRemoved,
}: {
  connection: ModelConnectionDto;
  onClose: () => void;
  onRemoved: (name: string) => void;
}) {
  const queryClient = useQueryClient();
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
            <Trans>
              The server deletes the connection and its stored credentials. Pool
              entries that name this connection are removed. Supplier entries
              remain and can use other connections from that supplier.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The connection could not be removed. Try again.</Trans>
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep connection</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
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
