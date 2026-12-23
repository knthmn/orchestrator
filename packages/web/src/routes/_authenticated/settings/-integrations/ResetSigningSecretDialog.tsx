import { Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ConfirmDialog } from "@/components/page/FormDialog";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

export function ResetSigningSecretDialog({
  integration,
  onClose,
  onReset,
}: {
  integration: IntegrationDto;
  onClose: () => void;
  onReset: () => void;
}) {
  const name = integration.name;
  const queryClient = useQueryClient();
  const reset = useMutation(
    orpc.integrations.resetSigningSecret.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({
          queryKey: orpc.integrations.key(),
        });
        onReset();
      },
    }),
  );
  return (
    <ConfirmDialog
      title={<Trans>Reset the signing secret for {name}?</Trans>}
      description={
        integration.kind === "notion" ? (
          <Trans>
            Its value is deleted. Events fail until you verify the subscription
            again in Notion.
          </Trans>
        ) : (
          <Trans>
            Its value is deleted. Events fail until you enter a replacement
            signing secret for this connection.
          </Trans>
        )
      }
      confirmLabel={<Trans>Reset</Trans>}
      isPending={reset.isPending}
      error={
        reset.isError ? (
          <Trans>It could not be reset. Try again.</Trans>
        ) : undefined
      }
      onClose={onClose}
      onConfirm={() => {
        reset.mutate({ integrationId: integration.id });
      }}
    />
  );
}
