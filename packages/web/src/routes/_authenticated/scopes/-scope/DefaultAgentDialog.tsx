import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { EmptyState, ErrorState } from "@/components/page/ListStates";
import { AgentPicker } from "@/components/ui/agent-picker";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

export function DefaultAgentDialog({
  scope,
  agents,
  onClose,
  onSaved,
}: {
  scope: ScopeDto;
  agents: AgentDto[];
  onClose: () => void;
  onSaved: (agentName: string | undefined) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const candidates = agents.filter(
    (agent) => agent.scopeId === scope.id && agent.archivedAt === null,
  );
  const [agentId, setAgentId] = useState(
    scope.defaultAgentId ?? candidates[0]?.id ?? "",
  );
  const selectId = useId();
  const save = useMutation(
    orpc.scopes.setDefaultAgent.mutationOptions({
      onSuccess: async (saved) => {
        await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
        onSaved(
          agents.find((agent) => agent.id === saved.defaultAgentId)?.name,
        );
        onClose();
      },
    }),
  );
  const scopeName = scope.name;
  const isRoot = scope.parentId === null;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`Default agent of ${scopeName}`}</DialogTitle>
          <DialogDescription>
            {isRoot ? (
              <Trans>
                Messages addressed to this scope, and to scopes below it without
                a default agent, reach this agent.
              </Trans>
            ) : (
              <Trans>
                Messages addressed to this scope, and to scopes below it without
                a default agent, reach this agent. Without one, they reach the
                default agent of the scope above.
              </Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        {candidates.length === 0 ? (
          <EmptyState
            title={<Trans>This scope has no active agents.</Trans>}
            description={<Trans>Move or create an agent in it first.</Trans>}
          />
        ) : (
          <form
            id="default-agent-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save.mutate({ scopeId: scope.id, agentId });
            }}
          >
            <Field>
              <FieldLabel htmlFor={selectId}>
                <Trans>Agent</Trans>
              </FieldLabel>
              <AgentPicker
                id={selectId}
                label={t`Agent`}
                value={agentId}
                agents={candidates}
                scopes={[scope]}
                onValueChange={(value) => {
                  if (value !== null) {
                    setAgentId(value);
                    if (save.isError) save.reset();
                  }
                }}
              />
            </Field>
          </form>
        )}
        {save.isError ? (
          <ErrorState
            message={<Trans>The default agent could not be saved.</Trans>}
            onRetry={() => {
              if (save.variables !== undefined) save.mutate(save.variables);
            }}
            isRetrying={save.isPending}
          />
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          {isRoot || scope.defaultAgentId === null ? null : (
            <Button
              variant="ghost"
              isPending={save.isPending && save.variables.agentId === null}
              onClick={() => {
                save.mutate({ scopeId: scope.id, agentId: null });
              }}
            >
              <Trans>Remove default agent</Trans>
            </Button>
          )}
          {candidates.length === 0 ? null : (
            <Button
              type="submit"
              form="default-agent-form"
              isPending={save.isPending && save.variables.agentId !== null}
            >
              <Trans>Set default agent</Trans>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
