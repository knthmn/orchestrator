import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { ErrorState } from "@/components/page/ListStates";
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
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillDto } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

export function MoveSkillDialog({
  skill,
  scopes,
  discardsEdits,
  onClose,
  onMoved,
}: {
  skill: SkillDto;
  scopes: ScopeDto[];
  discardsEdits: boolean;
  onClose: () => void;
  onMoved: (moved: SkillDto) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [scopeId, setScopeId] = useState(skill.scope.id);
  const [unchanged, setUnchanged] = useState(false);
  const ids = { select: useId(), error: useId(), warning: useId() };
  const move = useMutation(
    orpc.skills.move.mutationOptions({
      onSuccess: async (moved) => {
        await queryClient.invalidateQueries({ queryKey: orpc.skills.key() });
        onMoved(moved);
        onClose();
      },
    }),
  );
  const nameTaken =
    move.isError &&
    isDefinedError(move.error) &&
    move.error.code === "SKILL_EXISTS";
  const name = skill.name;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`Move ${name}`}</DialogTitle>
          <DialogDescription>
            <Trans>
              Agents in the new scope and below see the skill. Agents in that
              scope and managers of that scope can edit the skill.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="move-skill-form"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (move.isPending) return;
            if (scopeId === skill.scope.id) {
              setUnchanged(true);
              return;
            }
            move.mutate({ scope: skill.scope.slug, name: skill.name, scopeId });
          }}
        >
          <Field data-invalid={unchanged || nameTaken}>
            <FieldLabel htmlFor={ids.select}>
              <Trans>Scope</Trans>
            </FieldLabel>
            <ScopePicker
              id={ids.select}
              value={scopeId}
              aria-invalid={unchanged || nameTaken}
              aria-describedby={unchanged || nameTaken ? ids.error : undefined}
              scopes={scopes}
              onValueChange={(value) => {
                if (value === null) return;
                setScopeId(value);
                setUnchanged(false);
                move.reset();
              }}
            />
            {unchanged ? (
              <FieldError id={ids.error}>
                <Trans>
                  The skill is already in this scope. Choose another.
                </Trans>
              </FieldError>
            ) : null}
            {nameTaken ? (
              <FieldError id={ids.error}>
                <Trans>
                  That scope already has a skill with this name. Choose another
                  scope.
                </Trans>
              </FieldError>
            ) : null}
          </Field>
          {discardsEdits ? (
            <p id={ids.warning} className="text-sm text-destructive">
              <Trans>
                Your changes to this skill are not saved. The move discards
                them; save them first to keep them.
              </Trans>
            </p>
          ) : null}
          {move.isError && !nameTaken ? (
            <ErrorState
              message={t`The skill could not be moved.`}
              onRetry={() => {
                if (!move.isPending)
                  move.mutate({
                    scope: skill.scope.slug,
                    name: skill.name,
                    scopeId,
                  });
              }}
              isRetrying={move.isPending}
            />
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="move-skill-form"
            isPending={move.isPending}
            aria-describedby={discardsEdits ? ids.warning : undefined}
          >
            <Trans>Move skill</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
