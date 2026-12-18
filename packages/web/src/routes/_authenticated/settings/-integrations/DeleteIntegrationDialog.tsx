import { Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { ConfirmDialog } from "@/components/page/FormDialog";
import type { IntegrationDto } from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

export function DeleteIntegrationDialog({
  integration,
  onClose,
  onDeleted,
}: {
  integration: IntegrationDto;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const queryClient = useQueryClient();
  const name = integration.name;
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
    <ConfirmDialog
      title={<Trans>Delete the {name} integration?</Trans>}
      description={
        <Trans>
          Its webhook addresses stop working, every agent and scope with access
          loses its tools, and its grants and object ownership records are
          deleted along with its credentials. The access history keeps the
          removed grants.
        </Trans>
      }
      confirmLabel={<Trans>Delete integration</Trans>}
      onClose={onClose}
      onConfirm={() => {
        remove.mutate({ integrationId: integration.id });
      }}
      isPending={remove.isPending}
      error={
        remove.isError ? (
          <Trans>The integration could not be deleted. Try again.</Trans>
        ) : undefined
      }
    />
  );
}
