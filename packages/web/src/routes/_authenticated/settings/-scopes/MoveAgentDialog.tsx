import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { OptionSelect } from "@/components/ui/option-select";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

export function MoveAgentDialog({
  agent,
  scopes,
  onClose,
  onMoved,
}: {
  agent: AgentDto;
  scopes: ScopeDto[];
  onClose: () => void;
  onMoved: (agentName: string, scopeName: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [scopeId, setScopeId] = useState(agent.scopeId);
  const [unchanged, setUnchanged] = useState(false);
  const ids = { select: useId(), error: useId() };
  const move = useMutation(
    orpc.agents.move.mutationOptions({
      onSuccess: async (moved) => {
        await queryClient.invalidateQueries({ queryKey: orpc.agents.key() });
        const target = scopes.find((scope) => scope.id === moved.scopeId);
        onMoved(moved.name, target?.name ?? "");
        onClose();
      },
    }),
  );
  const agentName = agent.name;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`Move ${agentName}`}</DialogTitle>
          <DialogDescription>
            <Trans>
              The agent keeps its desk, history and machine. Its next model
              request runs in the new scope.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="move-agent-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (scopeId === agent.scopeId) {
              setUnchanged(true);
              return;
            }
            move.mutate({ agentId: agent.id, scopeId });
          }}
        >
          <Field data-invalid={unchanged}>
            <FieldLabel htmlFor={ids.select}>
              <Trans>Scope</Trans>
            </FieldLabel>
            <OptionSelect
              id={ids.select}
              value={scopeId}
              aria-invalid={unchanged}
              aria-describedby={unchanged ? ids.error : undefined}
              options={scopeTree(scopes).map((node) => ({
                value: node.scope.id,
                label: scopeOptionLabel(node),
              }))}
              onValueChange={(value) => {
                setScopeId(value);
                setUnchanged(false);
                move.reset();
              }}
            />
            {unchanged ? (
              <FieldError id={ids.error}>
                <Trans>
                  The agent is already in this scope. Choose another.
                </Trans>
              </FieldError>
            ) : null}
          </Field>
          {move.isError ? (
            <p role="alert" className="mt-4 text-sm text-destructive">
              <Trans>The agent could not be moved. Try again.</Trans>
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="move-agent-form"
            isPending={move.isPending}
          >
            <Trans>Move agent</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
