import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { toast } from "sonner";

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
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { AgentDto } from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";

export function ResetMachineDialog({
  agent,
  open,
  onOpenChange,
}: {
  agent: AgentDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const checkboxId = useId();
  const [deleteWork, setDeleteWork] = useState(false);
  const agentName = agent.name;
  const reset = useMutation(
    orpc.agents.resetMachine.mutationOptions({
      onSuccess: async (_saved, input) => {
        await queryClient.invalidateQueries({ queryKey: orpc.agents.key() });
        toast.success(
          input.deleteWork
            ? t`The machine of ${agentName} was reset and its /work deleted.`
            : t`The machine of ${agentName} was reset.`,
        );
        setDeleteWork(false);
        reset.reset();
        onOpenChange(false);
      },
    }),
  );
  const error =
    reset.isError && isDefinedError(reset.error) ? reset.error : undefined;
  const busy = error?.code === "AGENT_BUSY";
  const failure =
    error?.code === "MACHINE_NOT_RESET" ? error.data.reason : undefined;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && reset.isPending) return;
        if (!next) {
          setDeleteWork(false);
          reset.reset();
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Reset the machine of {agentName}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>
              The machine stops and its disk is deleted. The next tool call
              starts from the current image, without the software the agent
              installed. Chat history and attachments stay.
            </Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field orientation="horizontal" className="w-auto text-sm">
          <Checkbox
            id={checkboxId}
            checked={deleteWork}
            disabled={reset.isPending}
            onCheckedChange={(checked) => {
              setDeleteWork(checked);
              reset.reset();
            }}
          />
          <FieldLabel htmlFor={checkboxId}>
            <Trans>
              Also delete /work, with the agent&apos;s checkouts and files
            </Trans>
          </FieldLabel>
        </Field>
        {reset.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {busy ? (
              <Trans>
                The agent or one of its subagents is working, or its machine is
                starting. Reset the machine when the agent is idle.
              </Trans>
            ) : failure === "STILL_RUNNING" ? (
              <Trans>
                The machine was not reset because its old VM has not exited. Its
                saved disk and /work were kept. Try again later.
              </Trans>
            ) : failure === "TIMED_OUT" ? (
              <Trans>
                The machine was not reset because it did not stop in time. Its
                saved disk and /work were kept. Try again in a minute.
              </Trans>
            ) : failure === "SHUTTING_DOWN" ? (
              <Trans>
                The machine was not reset because the server is shutting down.
                Its saved disk and /work were kept. Try again after it restarts.
              </Trans>
            ) : (
              <Trans>The machine could not be reset. Try again.</Trans>
            )}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={reset.isPending}>
            <Trans>Keep machine</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={reset.isPending}
            onClick={() => {
              reset.mutate({ agentId: agent.id, deleteWork });
            }}
          >
            {deleteWork ? (
              <Trans>Reset machine and delete /work</Trans>
            ) : (
              <Trans>Reset machine</Trans>
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
