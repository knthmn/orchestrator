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
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

export function ClearStateDialog({
  trigger,
  onClose,
  onCleared,
}: {
  trigger: TriggerDto;
  onClose: () => void;
  onCleared: () => void;
}) {
  const queryClient = useQueryClient();
  const name = trigger.name;
  const clear = useMutation(
    orpc.triggers.resetState.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
        onCleared();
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
            <Trans>Clear the state of {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              The handler starts its next run without state, as if it never ran.
              It may send messages about things it already reported.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {clear.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The state could not be cleared. Try again.</Trans>
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep it</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={clear.isPending}
            onClick={() => {
              clear.mutate({ triggerId: trigger.id });
            }}
          >
            <Trans>Clear state</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
