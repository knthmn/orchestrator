import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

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
  const integrations = useQuery(orpc.integrations.list.queryOptions());
  const lostSecrets = (secrets.data?.secrets ?? []).filter((secret) =>
    secret.agentIds.includes(agent.id),
  );
  const lostTriggers = (triggers.data?.triggers ?? []).filter((trigger) =>
    trigger.targets.some((target) => target.agentId === agent.id),
  );
  const lostFallbacks = (integrations.data?.integrations ?? []).filter(
    (integration) => integration.fallbackAgent?.id === agent.id,
  );
  const movedIntegrations = (integrations.data?.integrations ?? []).filter(
    (integration) => integration.agent?.id === agent.id,
  );
  const movedNames = movedIntegrations.map(({ name }) => name).join(", ");
  const movedGranted = movedIntegrations.some(
    ({ commandGrants }) => commandGrants.length > 0,
  );
  const checked =
    secrets.isSuccess && triggers.isSuccess && integrations.isSuccess;
  const move = useMutation(
    orpc.agents.move.mutationOptions({
      onSuccess: async (moved) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.agents.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.scopes.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.secrets.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.triggers.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.skills.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.integrations.key() }),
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
            if (!checked) return;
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
            {secrets.isPending ||
            triggers.isPending ||
            integrations.isPending ? (
              <SkeletonRows
                label={t`Checking what the move removes`}
                rows={2}
              />
            ) : secrets.isError || triggers.isError || integrations.isError ? (
              <ErrorState
                message={
                  <Trans>What the move removes could not be checked.</Trans>
                }
                onRetry={() => {
                  void secrets.refetch();
                  void triggers.refetch();
                  void integrations.refetch();
                }}
                isRetrying={
                  secrets.isFetching ||
                  triggers.isFetching ||
                  integrations.isFetching
                }
              />
            ) : scopeId === null ? null : (
              <>
                <p>
                  <Trans>The move removes:</Trans>
                </p>
                <ul className="list-disc pl-5">
                  <li>
                    <Trans>
                      Ownership of integration objects, such as issues and pages
                    </Trans>
                  </li>
                  {agent.managesScope ? (
                    <li>
                      <Trans>Manager role of the current scope</Trans>
                    </li>
                  ) : null}
                  {agent.administrator ? (
                    <li>
                      <Trans>Administrator</Trans>
                    </li>
                  ) : null}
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
                  {lostFallbacks.map(({ id, name }) => (
                    <li
                      key={id}
                    >{t`Fallback agent of the integration ${name}`}</li>
                  ))}
                </ul>
                {movedIntegrations.length > 0 ? (
                  <p>
                    {movedGranted
                      ? t`Its own connections move with it and lose command access: ${movedNames}.`
                      : t`Its own connections move with it: ${movedNames}.`}
                  </p>
                ) : null}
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
              message={<Trans>The agent could not be moved. Try again.</Trans>}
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
            disabled={!checked}
          >
            <Trans>Move agent</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
