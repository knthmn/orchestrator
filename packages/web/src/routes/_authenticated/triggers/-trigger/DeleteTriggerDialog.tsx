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

export function DeleteTriggerDialog({
  trigger,
  onClose,
  onDeleted,
}: {
  trigger: TriggerDto;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const name = trigger.name;
  const isWebhook = trigger.kind === "webhook";
  const remove = useMutation(
    orpc.triggers.delete.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.triggers.key() });
        if (isWebhook)
          await queryClient.invalidateQueries({
            queryKey: orpc.webhookProposals.key(),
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
            {isWebhook ? (
              <Trans>Delete the webhook {name}?</Trans>
            ) : (
              <Trans>Delete the trigger {name}?</Trans>
            )}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isWebhook ? (
              <Trans>
                Its address stops working, its private secrets are deleted and
                its name becomes free. Its requests and runs are kept. A message
                it already sent stays on the desk.
              </Trans>
            ) : (
              <Trans>
                The trigger stops, its private secrets are deleted and its name
                becomes free. Its record and runs are kept. A message it already
                sent stays on the desk.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError ? (
          <ErrorState
            message={
              isWebhook
                ? t`The webhook could not be deleted.`
                : t`The trigger could not be deleted.`
            }
            onRetry={() => {
              remove.mutate({ triggerId: trigger.id });
            }}
            isRetrying={remove.isPending}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={remove.isPending}
            onClick={() => {
              remove.mutate({ triggerId: trigger.id });
            }}
          >
            {isWebhook ? (
              <Trans>Delete webhook</Trans>
            ) : (
              <Trans>Delete trigger</Trans>
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
