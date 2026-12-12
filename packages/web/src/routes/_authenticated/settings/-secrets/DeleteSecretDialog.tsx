import { Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { SecretDto } from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";

export function DeleteSecretDialog({
  secret,
  what,
  onClose,
  onDeleted,
}: {
  secret: SecretDto;
  what: "secret" | "value";
  onClose: () => void;
  onDeleted: (key: string) => void;
}) {
  const queryClient = useQueryClient();
  const key = secret.key;
  const options = {
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
      onDeleted(key);
    },
  };
  const deleteSecret = useMutation(
    orpc.secrets.delete.mutationOptions(options),
  );
  const deleteValue = useMutation(
    orpc.secrets.deleteValue.mutationOptions(options),
  );
  const mutation = what === "secret" ? deleteSecret : deleteValue;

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
            {what === "secret" ? (
              <Trans>Delete the secret {key}?</Trans>
            ) : (
              <Trans>Delete the value of {key}?</Trans>
            )}
          </AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogBody>
          <AlertDialogDescription>
            {what === "secret" ? (
              <Trans>
                The secret, its value and its grants are deleted. Commands that
                use it fail from now on.
              </Trans>
            ) : (
              <Trans>
                The secret stays, without a value. Commands that use it fail
                until you set a new value.
              </Trans>
            )}
          </AlertDialogDescription>
          {mutation.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>It could not be deleted. Try again.</Trans>
            </p>
          ) : null}
        </AlertDialogBody>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={mutation.isPending}
            onClick={() => {
              mutation.mutate({ secretId: secret.id });
            }}
          >
            {what === "secret" ? (
              <Trans>Delete secret</Trans>
            ) : (
              <Trans>Delete value</Trans>
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
