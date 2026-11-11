import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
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
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SkillDto } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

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
              Agents of the new scope and the scopes below it see the skill.
              Only agents of that scope can change it. Running machines see the
              move at once.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="move-skill-form"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (scopeId === skill.scope.id) {
              setUnchanged(true);
              return;
            }
            move.mutate({ scope: skill.scope.slug, name: skill.name, scopeId });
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
                  The skill is already in this scope. Choose another.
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
          {move.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {nameTaken ? (
                <Trans>
                  That scope already has a skill with this name. Choose another
                  scope.
                </Trans>
              ) : (
                <Trans>The skill could not be moved. Try again.</Trans>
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
