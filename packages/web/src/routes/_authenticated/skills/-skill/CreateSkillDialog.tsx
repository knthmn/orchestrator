import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { ErrorState } from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ScopePicker } from "@/components/ui/scope-picker";
import { Textarea } from "@/components/ui/textarea";
import type { ScopeDto } from "@/definitions/scope.defn";
import {
  SKILL_DESCRIPTION_MAX_LENGTH,
  SKILL_NAME_MAX_LENGTH,
  SKILLS_GUEST_PATH,
  type SkillDto,
  SkillName,
} from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

export function CreateSkillDialog({
  scopes,
  defaultScopeId,
  onClose,
  onCreated,
}: {
  scopes: ScopeDto[];
  defaultScopeId?: string;
  onClose: () => void;
  onCreated: (skill: SkillDto) => void;
}) {
  const { t, i18n } = useLingui();
  const mount = SKILLS_GUEST_PATH;
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [scopeId, setScopeId] = useState(
    scopes.find((scope) => scope.id === defaultScopeId)?.id ??
      scopes.find((scope) => scope.parentId === null)?.id ??
      "",
  );
  const [checked, setChecked] = useState(false);
  const ids = {
    scope: useId(),
    scopeHint: useId(),
    name: useId(),
    nameHint: useId(),
    nameError: useId(),
    description: useId(),
    descriptionHint: useId(),
    descriptionError: useId(),
  };
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  const create = useMutation(
    orpc.skills.create.mutationOptions({
      onSuccess: async (skill) => {
        await queryClient.invalidateQueries({ queryKey: orpc.skills.key() });
        onCreated(skill);
        onClose();
      },
    }),
  );

  const numbers = new Intl.NumberFormat(i18n.locale);
  const nameMax = numbers.format(SKILL_NAME_MAX_LENGTH);
  const descriptionMax = numbers.format(SKILL_DESCRIPTION_MAX_LENGTH);
  const trimmedName = name.trim();
  const trimmedDescription = description.trim();
  const nameTaken =
    create.isError &&
    isDefinedError(create.error) &&
    create.error.code === "SKILL_EXISTS";
  const nameError = nameTaken
    ? t`This scope already has a skill with this name. Choose another name.`
    : !checked
      ? undefined
      : trimmedName === ""
        ? t`Enter a name for the skill.`
        : !SkillName.safeParse(trimmedName).success
          ? t`Use only lowercase letters, digits and single hyphens in the name, at most ${nameMax} characters.`
          : undefined;
  const descriptionError = !checked
    ? undefined
    : trimmedDescription === ""
      ? t`Enter when agents should use the skill.`
      : trimmedDescription.length > SKILL_DESCRIPTION_MAX_LENGTH
        ? t`Shorten the description to ${descriptionMax} characters or fewer.`
        : undefined;
  const otherError =
    create.isError && !nameTaken
      ? t`The skill could not be created. Try again.`
      : undefined;

  const remaining = SKILL_DESCRIPTION_MAX_LENGTH - trimmedDescription.length;

  useEffect(() => {
    if (nameTaken) nameRef.current?.focus();
  }, [nameTaken]);

  const submit = () => {
    if (create.isPending) return;
    setChecked(true);
    if (!SkillName.safeParse(trimmedName).success) {
      nameRef.current?.focus();
      return;
    }
    if (
      trimmedDescription === "" ||
      trimmedDescription.length > SKILL_DESCRIPTION_MAX_LENGTH
    ) {
      descriptionRef.current?.focus();
      return;
    }
    create.mutate({
      scopeId,
      name: trimmedName,
      description: trimmedDescription,
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <Trans>Create skill</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Write the steps after creating the skill.</Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id="skill-form"
            className="space-y-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Field>
              <FieldLabel htmlFor={ids.scope}>
                <Trans>Scope</Trans>
              </FieldLabel>
              <ScopePicker
                id={ids.scope}
                value={scopeId}
                aria-describedby={ids.scopeHint}
                scopes={scopes}
                onValueChange={(value) => {
                  if (value === null) return;
                  setScopeId(value);
                  if (create.isError) create.reset();
                }}
              />
              <FieldDescription id={ids.scopeHint}>
                <Trans>
                  Agents in this scope and managers of this scope can edit the
                  skill.
                </Trans>
              </FieldDescription>
            </Field>
            <Field data-invalid={nameError !== undefined}>
              <FieldLabel htmlFor={ids.name}>
                <Trans>Name</Trans>
              </FieldLabel>
              <Input
                ref={nameRef}
                id={ids.name}
                value={name}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={nameError !== undefined}
                aria-describedby={
                  nameError === undefined
                    ? ids.nameHint
                    : `${ids.nameHint} ${ids.nameError}`
                }
                onChange={(event) => {
                  setName(event.target.value);
                  if (create.isError) create.reset();
                }}
              />
              <FieldDescription id={ids.nameHint}>
                <Trans>
                  Lowercase letters, digits and hyphens, for example deploy-web.
                  It is also the folder name in {mount}.
                </Trans>
              </FieldDescription>
              {nameError === undefined ? null : (
                <FieldError id={ids.nameError}>{nameError}</FieldError>
              )}
            </Field>
            <Field data-invalid={descriptionError !== undefined}>
              <FieldLabel htmlFor={ids.description}>
                <Trans>Description</Trans>
              </FieldLabel>
              <Textarea
                ref={descriptionRef}
                id={ids.description}
                value={description}
                rows={3}
                aria-invalid={descriptionError !== undefined}
                aria-describedby={
                  descriptionError === undefined
                    ? ids.descriptionHint
                    : `${ids.descriptionHint} ${ids.descriptionError}`
                }
                onChange={(event) => {
                  setDescription(event.target.value);
                }}
              />
              <FieldDescription id={ids.descriptionHint}>
                <Trans>
                  What the skill does and when agents should use it.
                </Trans>{" "}
                {remaining >= 0 ? (
                  <Plural
                    value={remaining}
                    one="# character left"
                    other="# characters left"
                  />
                ) : (
                  <Plural
                    value={-remaining}
                    one="# character too many"
                    other="# characters too many"
                  />
                )}
              </FieldDescription>
              {descriptionError === undefined ? null : (
                <FieldError id={ids.descriptionError}>
                  {descriptionError}
                </FieldError>
              )}
            </Field>
            {otherError === undefined ? null : (
              <ErrorState
                message={otherError}
                onRetry={submit}
                isRetrying={create.isPending}
              />
            )}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" form="skill-form" isPending={create.isPending}>
            <Trans>Create skill</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
