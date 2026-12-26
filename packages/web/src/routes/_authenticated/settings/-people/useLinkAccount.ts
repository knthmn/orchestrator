import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import type { ExternalIdentityDto } from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

import { accountName } from "./usePeopleLabels";

export function useLinkAccount(onLinked: (label: string) => Promise<void>) {
  const queryClient = useQueryClient();
  const onSuccess = (identity: ExternalIdentityDto) =>
    onLinked(accountName(identity));
  const byId = useMutation(
    orpc.integrations.addIdentity.mutationOptions({ onSuccess }),
  );
  const suggested = useMutation(
    orpc.integrations.linkSuggestedAccount.mutationOptions({
      onSuccess,
      onError: (error) => {
        if (isDefinedError(error) && error.code === "NOT_SUGGESTED")
          void queryClient.invalidateQueries({
            queryKey: orpc.integrations.suggestedAccounts.key(),
          });
      },
    }),
  );
  return {
    byId,
    suggested,
    isPending: byId.isPending || suggested.isPending,
    isError: byId.isError || suggested.isError,
    exists:
      (isDefinedError(byId.error) && byId.error.code === "IDENTITY_EXISTS") ||
      (isDefinedError(suggested.error) &&
        suggested.error.code === "IDENTITY_EXISTS"),
    notSuggested:
      isDefinedError(suggested.error) &&
      suggested.error.code === "NOT_SUGGESTED",
    reset: () => {
      byId.reset();
      suggested.reset();
    },
  };
}

export type LinkAccount = ReturnType<typeof useLinkAccount>;
