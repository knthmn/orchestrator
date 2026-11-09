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
import type { IntegrationDto } from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

export function DeleteIntegrationDialog({
  integration,
  scopeName,
  onClose,
  onDeleted,
}: {
  integration: IntegrationDto;
  scopeName: string;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const name = integration.kindName;
  const remove = useMutation(
    orpc.integrations.delete.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onDeleted(name);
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
            <Trans>
              Delete the {name} integration of {scopeName}?
            </Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              Its webhook addresses stop working, agents lose its tools unless a
              scope above has the same service, and the records of which agent
              owns which object are deleted. Its secrets stay.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>It could not be deleted. Try again.</Trans>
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
              remove.mutate({ integrationId: integration.id });
            }}
          >
            <Trans>Delete integration</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
