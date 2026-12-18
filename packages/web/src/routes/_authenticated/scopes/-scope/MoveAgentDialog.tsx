import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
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
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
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
  const secretChanges = accessChanges(
    secrets.data?.secrets ?? [],
    agent,
    scopeId,
  );
  const connectionChanges = accessChanges(
    integrations.data?.integrations ?? [],
    agent,
    scopeId,
  );
  const lostTriggers = (triggers.data?.triggers ?? []).filter((trigger) =>
    trigger.targets.some((target) => target.agentId === agent.id),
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
                <AccessChanges
                  secrets={secretChanges}
                  connections={connectionChanges}
                  agent={agent}
                  scopeId={scopeId}
                />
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
                  {secretChanges.lost.map(({ id, key }) => (
                    <li
                      key={id}
                    >{t`Use of the secret ${key}, granted to the old scope`}</li>
                  ))}
                  {connectionChanges.lost.map(({ id, name }) => (
                    <li
                      key={id}
                    >{t`Use of the connection ${name}, granted to the old scope`}</li>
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

type Granted = {
  id: string;
  grants: {
    recipient: { kind: "agent" | "scope"; id: string };
    level?: "native" | "command";
  }[];
};

type Changes<T> = { kept: T[]; gained: T[]; lost: T[]; commands: T[] };

const RANK = { none: 0, native: 1, command: 2 } as const;
type Level = keyof typeof RANK;

function accessChanges<T extends Granted>(
  resources: T[],
  agent: Pick<AgentDto, "id" | "scopeId">,
  scopeId: string | null,
): Changes<T> {
  const levelIn = (resource: T, scope: string | null): Level =>
    resource.grants.reduce<Level>((best, grant) => {
      const applies =
        grant.recipient.kind === "agent"
          ? grant.recipient.id === agent.id
          : grant.recipient.id === scope;
      const level = applies ? (grant.level ?? "native") : "none";
      return RANK[level] > RANK[best] ? level : best;
    }, "none");
  const changes: Changes<T> = { kept: [], gained: [], lost: [], commands: [] };
  if (scopeId === null) return changes;
  for (const resource of resources) {
    const before = levelIn(resource, agent.scopeId);
    const after = levelIn(resource, scopeId);
    if (before === "none" && after === "none") continue;
    if (before === "none") changes.gained.push(resource);
    else if (after === "none") changes.lost.push(resource);
    else changes.kept.push(resource);
    if (before !== "none" && after !== "none" && before !== after)
      changes.commands.push(resource);
  }
  return changes;
}

function AccessChanges({
  secrets,
  connections,
  agent,
  scopeId,
}: {
  secrets: Changes<SecretDto>;
  connections: Changes<IntegrationDto>;
  agent: Pick<AgentDto, "id" | "scopeId">;
  scopeId: string;
}) {
  const commandsNow = (connection: IntegrationDto, scope: string | null) =>
    connection.grants.some(
      (grant) =>
        grant.level === "command" &&
        (grant.recipient.kind === "agent"
          ? grant.recipient.id === agent.id
          : grant.recipient.id === scope),
    );
  const gainsCommands = connections.commands.filter((connection) =>
    commandsNow(connection, scopeId),
  );
  const losesCommands = connections.commands.filter(
    (connection) => !commandsNow(connection, scopeId),
  );
  if (
    secrets.kept.length === 0 &&
    secrets.gained.length === 0 &&
    connections.kept.length === 0 &&
    connections.gained.length === 0
  )
    return null;
  return (
    <div className="mb-3 space-y-1">
      {secrets.kept.length === 0 ? null : (
        <p>
          <Trans>Keeps the secrets:</Trans>{" "}
          <SecretLinks secrets={secrets.kept} />
        </p>
      )}
      {connections.kept.length === 0 ? null : (
        <p>
          <Trans>Keeps the connections:</Trans>{" "}
          <ConnectionLinks connections={connections.kept} />
        </p>
      )}
      {secrets.gained.length === 0 ? null : (
        <p>
          <Trans>Gains the secrets granted to the new scope:</Trans>{" "}
          <SecretLinks secrets={secrets.gained} />
        </p>
      )}
      {connections.gained.length === 0 ? null : (
        <p>
          <Trans>Gains the connections granted to the new scope:</Trans>{" "}
          <ConnectionLinks connections={connections.gained} />
        </p>
      )}
      {gainsCommands.length === 0 ? null : (
        <p>
          <Trans>Gains command access to:</Trans>{" "}
          <ConnectionLinks connections={gainsCommands} />
        </p>
      )}
      {losesCommands.length === 0 ? null : (
        <p>
          <Trans>Loses command access to:</Trans>{" "}
          <ConnectionLinks connections={losesCommands} />
        </p>
      )}
    </div>
  );
}

function ConnectionLinks({ connections }: { connections: IntegrationDto[] }) {
  return (
    <>
      {connections.map((connection, index) => (
        <span key={connection.id}>
          {index === 0 ? null : ", "}
          <Link
            to="/settings/integrations/$integrationId"
            params={{ integrationId: connection.id }}
            className="underline underline-offset-4"
          >
            {connection.name}
          </Link>
        </span>
      ))}
    </>
  );
}

function SecretLinks({ secrets }: { secrets: SecretDto[] }) {
  return (
    <>
      {secrets.map((secret, index) => (
        <span key={secret.id}>
          {index === 0 ? null : ", "}
          <Link
            to="/settings/secrets/$secretId"
            params={{ secretId: secret.id }}
            className="font-mono text-xs underline underline-offset-4"
          >
            {secret.key}
          </Link>
        </span>
      ))}
    </>
  );
}
