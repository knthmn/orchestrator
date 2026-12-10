import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { DefaultAgentError } from "@/components/DefaultAgentError";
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
import {
  ancestorIds,
  isWithin,
  scopeOptionLabel,
  scopeTree,
} from "@/lib/scopeTree";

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
  const ids = { select: useId(), error: useId(), losses: useId() };
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const visible = ancestorIds(scopes, scopeId);
  const lostSecrets = (secrets.data?.secrets ?? []).filter(
    (secret) =>
      secret.agentIds.includes(agent.id) && !visible.includes(secret.scopeId),
  );
  const lostTriggers = (triggers.data?.triggers ?? []).filter(
    (trigger) =>
      trigger.targets.some((target) => target.agentId === agent.id) &&
      !isWithin(scopes, scopeId, trigger.scopeId),
  );
  const move = useMutation(
    orpc.agents.move.mutationOptions({
      onSuccess: async (moved) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.agents.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.scopes.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.secrets.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.triggers.key() }),
        ]);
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
            if (!secrets.isSuccess || !triggers.isSuccess) return;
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
          <div id={ids.losses} role="status" className="mt-4 space-y-1 text-sm">
            {secrets.isPending || triggers.isPending ? (
              <p className="text-muted-foreground">
                <Trans>Checking what the move removes…</Trans>
              </p>
            ) : secrets.isError || triggers.isError ? (
              <p className="text-destructive">
                <Trans>
                  What the move removes could not be checked. Close the dialog
                  and try again.
                </Trans>
              </p>
            ) : lostSecrets.length === 0 && lostTriggers.length === 0 ? null : (
              <>
                <p>
                  <Trans>
                    The move removes these, because they belong to scopes
                    outside the new one:
                  </Trans>
                </p>
                <ul className="list-disc pl-5">
                  {lostSecrets.map(({ id, key }) => (
                    <li key={id}>{t`Grant of the secret ${key}`}</li>
                  ))}
                  {lostTriggers.map(({ id, name, targets }) => (
                    <li key={id}>
                      {targets.length === 1
                        ? t`Target of the trigger ${name}, which is then paused`
                        : t`Target of the trigger ${name}`}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          {move.isError ? (
            <p role="alert" className="mt-4 text-sm text-destructive">
              {isDefinedError(move.error) &&
              move.error.code === "AGENT_IS_DEFAULT" ? (
                <DefaultAgentError scope={move.error.data.scope} />
              ) : isDefinedError(move.error) &&
                move.error.code === "HAS_AGENT_INTEGRATION" ? (
                <AgentIntegrationError kind={move.error.data.kind} />
              ) : (
                <Trans>The agent could not be moved. Try again.</Trans>
              )}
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
            aria-describedby={ids.losses}
          >
            <Trans>Move agent</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AgentIntegrationError({ kind }: { kind: string }) {
  return (
    <Trans>
      The agent has its own {kind} integration in its current scope, so it
      cannot move.
    </Trans>
  );
}
