import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ErrorState } from "@/components/page/ListStates";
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
  const { t } = useLingui();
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
          <ErrorState
            message={t`The state could not be cleared.`}
            onRetry={() => {
              clear.mutate({ triggerId: trigger.id });
            }}
            isRetrying={clear.isPending}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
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
