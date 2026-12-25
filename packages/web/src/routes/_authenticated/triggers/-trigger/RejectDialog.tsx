import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useAgentLabels } from "@/components/agent/AgentName";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  PROPOSAL_NOTE_MAX_LENGTH,
  type WebhookProposalDto,
} from "@/definitions/webhookProposal.defn";
import { orpc } from "@/lib/orpc";

import { useSaveErrors } from "./useSaveErrors";

export function RejectDialog({
  proposal,
  onClose,
  onRejected,
}: {
  proposal: WebhookProposalDto;
  onClose: () => void;
  onRejected: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const saveErrors = useSaveErrors();
  const { identity, label } = useAgentLabels();
  const [note, setNote] = useState("");
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: orpc.webhookProposals.key() });
  const reject = useMutation(
    orpc.webhookProposals.reject.mutationOptions({
      onSuccess: async () => {
        await refresh();
        onRejected();
      },
      onError: refresh,
    }),
  );
  const submit = () => {
    if (reject.isPending) return;
    reject.mutate({
      proposalId: proposal.id,
      revision: proposal.revision,
      note,
    });
  };
  const { agentId } = proposal;
  const agent =
    agentId === null || identity(agentId) === undefined
      ? t`The agent`
      : label(agentId);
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
            <Trans>Reject this proposal?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>{agent} gets a message with your note.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field>
          <FieldLabel htmlFor="reject-note">
            <Trans>Note (optional)</Trans>
          </FieldLabel>
          <Textarea
            id="reject-note"
            rows={3}
            maxLength={PROPOSAL_NOTE_MAX_LENGTH}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </Field>
        {reject.isError ? (
          <ErrorState
            message={
              saveErrors(reject.error).other ??
              t`The proposal could not be rejected.`
            }
            onRetry={submit}
            isRetrying={reject.isPending}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={reject.isPending}
            onClick={submit}
          >
            <Trans>Reject proposal</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
