import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { DefaultAgentError } from "@/components/DefaultAgentError";
import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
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
import { ScopePicker } from "@/components/ui/scope-picker";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";
import { ancestorIds, isWithin } from "@/lib/scopeTree";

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
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [unchanged, setUnchanged] = useState(false);
  const ids = { select: useId(), error: useId(), losses: useId() };
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const visible = ancestorIds(scopes, scopeId ?? agent.scopeId);
  const lostSecrets = (secrets.data?.secrets ?? []).filter(
    (secret) =>
      secret.agentIds.includes(agent.id) &&
      (!visible.includes(secret.scopeId) ||
        (!secret.includeChildScopes &&
          secret.scopeId !== (scopeId ?? agent.scopeId))),
  );
  const lostTriggers = (triggers.data?.triggers ?? []).filter(
    (trigger) =>
      trigger.targets.some((target) => target.agentId === agent.id) &&
      !isWithin(scopes, scopeId ?? agent.scopeId, trigger.scopeId),
  );
  const move = useMutation(
    orpc.agents.move.mutationOptions({
      onSuccess: async (moved) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.agents.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.scopes.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.secrets.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.triggers.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.skills.key() }),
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
            if (scopeId === null || scopeId === agent.scopeId) {
              setUnchanged(true);
              document.getElementById(ids.select)?.focus();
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
            <ScopePicker
              id={ids.select}
              label={t`Scope`}
              scopes={scopes}
              excludeIds={[agent.scopeId]}
              value={scopeId}
              aria-invalid={unchanged}
              aria-describedby={unchanged ? ids.error : undefined}
              onValueChange={(value) => {
                setScopeId(value);
                setUnchanged(false);
                move.reset();
              }}
            />
            {unchanged ? (
              <FieldError id={ids.error}>
                <Trans>Choose a destination scope.</Trans>
              </FieldError>
            ) : null}
          </Field>
          <div id={ids.losses} role="status" className="mt-4 space-y-1 text-sm">
            {secrets.isPending || triggers.isPending ? (
              <SkeletonRows
                label={t`Checking what the move removes`}
                rows={2}
              />
            ) : secrets.isError || triggers.isError ? (
              <ErrorState
                message={
                  <Trans>What the move removes could not be checked.</Trans>
                }
                onRetry={() => {
                  void secrets.refetch();
                  void triggers.refetch();
                }}
                isRetrying={secrets.isFetching || triggers.isFetching}
              />
            ) : scopeId === null ||
              (lostSecrets.length === 0 && lostTriggers.length === 0) ? null : (
              <>
                <p>
                  <Trans>
                    The move removes these, because they belong to scopes that
                    no longer allow access:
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
            <ErrorState
              onRetry={() => {
                if (scopeId !== null)
                  move.mutate({ agentId: agent.id, scopeId });
              }}
              isRetrying={move.isPending}
              message={
                isDefinedError(move.error) &&
                move.error.code === "AGENT_IS_DEFAULT" ? (
                  <DefaultAgentError scope={move.error.data.scope} />
                ) : isDefinedError(move.error) &&
                  move.error.code === "HAS_AGENT_INTEGRATION" ? (
                  <AgentIntegrationError kind={move.error.data.kind} />
                ) : (
                  <Trans>The agent could not be moved. Try again.</Trans>
                )
              }
            />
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
            disabled={!secrets.isSuccess || !triggers.isSuccess}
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
