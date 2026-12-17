import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { RelatedRecordsList } from "@/components/page/RelatedRecordsSummary";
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
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { secretRecipientRecords } from "./secretRecipientRecords";

function secretMoveLosses(
  secret: SecretDto,
  agents: AgentDto[],
  triggers: TriggerDto[],
): { agents: AgentDto[]; triggers: TriggerDto[] } {
  return {
    agents: agents.filter((agent) => secret.agentIds.includes(agent.id)),
    triggers: triggers.filter(
      (trigger) =>
        trigger.scopeId === secret.scopeId &&
        secret.triggerNames.includes(trigger.name),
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
  const [scopeId, setScopeId] = useState<string | null>(null);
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
  const losses =
    scopeId === null
      ? { agents: [], triggers: [] }
      : secretMoveLosses(secret, agents, triggers);
  const keyTaken =
    move.isError &&
    isDefinedError(move.error) &&
    move.error.code === "KEY_TAKEN";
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
              Only agents and triggers in the new scope can be granted the
              secret. The move removes all its grants.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="move-secret-form"
          className="shrink-0 space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (scopeId === null || scopeId === secret.scopeId) {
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
            <ScopePicker
              id={ids.select}
              label={t`Scope`}
              scopes={scopes}
              excludeIds={[secret.scopeId]}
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
            </div>
          </div>
          {move.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {keyTaken ? (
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
