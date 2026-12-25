import { Trans } from "@lingui/react/macro";
import { useBlocker } from "@tanstack/react-router";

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

export function UnsavedChangesGuard({
  dirty,
  isWebhook,
}: {
  dirty: boolean;
  isWebhook: boolean;
}) {
  const blocker = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: dirty,
    withResolver: true,
  });
  if (blocker.status !== "blocked") return null;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) blocker.reset();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Leave without saving?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isWebhook ? (
              <Trans>Your changes to this webhook are not saved yet.</Trans>
            ) : (
              <Trans>Your changes to this trigger are not saved yet.</Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep editing</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={() => {
              blocker.proceed();
            }}
          >
            <Trans>Discard changes</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
