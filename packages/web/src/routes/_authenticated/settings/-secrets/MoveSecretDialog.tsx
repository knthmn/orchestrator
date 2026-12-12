import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { RelatedRecordsList } from "@/components/page/RelatedRecordsSummary";
import { ScopeDot } from "@/components/scope/ScopeDot";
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
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";
import { isWithin, scopeOptionLabel, scopeTree } from "@/lib/scopeTree";
import { cascadingGrants } from "@/lib/secretGrants";

import { secretRecipientRecords } from "./secretRecipientRecords";

function secretMoveLosses(
  secret: SecretDto,
  scopeId: string,
  scopes: ScopeDto[],
  agents: AgentDto[],
  triggers: TriggerDto[],
): { agents: AgentDto[]; triggers: TriggerDto[]; passedOn: number } {
  const outside = agents.filter(
    (agent) =>
      secret.agentIds.includes(agent.id) &&
      !isWithin(scopes, agent.scopeId, scopeId),
  );
  const lost = new Set(
    cascadingGrants(
      secret.grants,
      outside.map((agent) => agent.id),
    ).map((grant) => grant.id),
  );
  const removed = new Set(
    secret.grants
      .filter(
        (grant) =>
          lost.has(grant.id) &&
          !secret.grants.some(
            (other) => other.agentId === grant.agentId && !lost.has(other.id),
          ),
      )
      .map((grant) => grant.agentId),
  );
  return {
    passedOn: lost.size,
    agents: agents.filter(
      (agent) =>
        secret.agentIds.includes(agent.id) &&
        (!isWithin(scopes, agent.scopeId, scopeId) || removed.has(agent.id)),
    ),
    triggers: triggers.filter(
      (trigger) =>
        secret.triggerNames.includes(trigger.name) &&
        !isWithin(scopes, trigger.scopeId, scopeId),
    ),
  };
}

export function MoveSecretDialog({
  secret,
  scopes,
  agents,
  triggers,
  onClose,
  onMoved,
}: {
  secret: SecretDto;
  scopes: ScopeDto[];
  agents: AgentDto[];
  triggers: TriggerDto[];
  onClose: () => void;
  onMoved: (key: string, scopeName: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [scopeId, setScopeId] = useState(secret.scopeId);
  const [unchanged, setUnchanged] = useState(false);
  const ids = { select: useId(), error: useId(), losses: useId() };
  const move = useMutation(
    orpc.secrets.move.mutationOptions({
      onSuccess: async (moved) => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: orpc.secrets.key() }),
          queryClient.invalidateQueries({ queryKey: orpc.triggers.key() }),
        ]);
        const target = scopes.find((scope) => scope.id === moved.scopeId);
        onMoved(moved.key, target?.name ?? "");
        onClose();
      },
    }),
  );
  const losses = secretMoveLosses(secret, scopeId, scopes, agents, triggers);
  const keyTaken =
    move.isError &&
    isDefinedError(move.error) &&
    move.error.code === "KEY_TAKEN";
  const usedBy =
    move.isError &&
    isDefinedError(move.error) &&
    move.error.code === "USED_BY_INTEGRATION"
      ? move.error.data.kind
      : undefined;
  const key = secret.key;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`Move ${key}`}</DialogTitle>
          <DialogDescription>
            <Trans>
              Agents in the new scope and below it can be granted the secret.
              Grants outside it are removed.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="move-secret-form"
          className="shrink-0 space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (scopeId === secret.scopeId) {
              setUnchanged(true);
              return;
            }
            move.mutate({ secretId: secret.id, scopeId });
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
                leading: <ScopeDot color={node.scope.color} />,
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
                  The secret is already in this scope. Choose another.
                </Trans>
              </FieldError>
            ) : null}
          </Field>
          <div className="space-y-3">
            <div id={ids.losses} role="status" className="space-y-1 text-sm">
              {losses.agents.length === 0 && losses.triggers.length === 0 ? (
                <p>
                  <Trans>No grants are removed.</Trans>
                </p>
              ) : (
                <p>
                  <Trans>The move removes access for</Trans>{" "}
                  <Plural
                    value={losses.agents.length}
                    one="# agent"
                    other="# agents"
                  />
                  {", "}
                  <Plural
                    value={losses.triggers.length}
                    one="# trigger"
                    other="# triggers"
                  />
                  .
                </p>
              )}
              {losses.passedOn === 0 ? null : (
                <p className="text-destructive">
                  <Plural
                    value={losses.passedOn}
                    one="The move also removes # passed-on grant."
                    other="The move also removes # passed-on grants."
                  />
                </p>
              )}
            </div>
          </div>
          {move.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {usedBy !== undefined ? (
                <Trans>
                  The {usedBy} integration uses this secret as its credential
                  and could no longer read it from that scope.
                </Trans>
              ) : keyTaken ? (
                <Trans>
                  A secret in that scope already has this key. Choose another
                  scope.
                </Trans>
              ) : (
                <Trans>The secret could not be moved. Try again.</Trans>
              )}
            </p>
          ) : null}
        </form>
        {losses.agents.length === 0 && losses.triggers.length === 0 ? null : (
          <RelatedRecordsList
            key={scopeId}
            title={t`Recipients losing access`}
            items={secretRecipientRecords(
              losses.agents,
              losses.triggers,
              scopes,
            )}
          />
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="move-secret-form"
            isPending={move.isPending}
            aria-describedby={ids.losses}
          >
            <Trans>Move secret</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
