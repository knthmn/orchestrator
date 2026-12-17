import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";

import { ErrorState } from "@/components/page/ListStates";
import { ScopeLink } from "@/components/scope/ScopeLink";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import type { SkillDto, SkillScope } from "@/definitions/skill.defn";
import { orpc } from "@/lib/orpc";

export function AffectedScopes({ scopes }: { scopes: SkillScope[] }) {
  if (scopes.length === 0) return null;
  return (
    <ul className="divide-y border-y text-sm">
      {scopes.map((scope) => (
        <li key={scope.id} className="py-2">
          <ScopeLink scope={scope} />
        </li>
      ))}
    </ul>
  );
}

export function useSkillMutationDone(onDone?: () => void) {
  const queryClient = useQueryClient();
  return async (saved: SkillDto) => {
    queryClient.setQueryData(
      orpc.skills.get.queryKey({
        input: { scope: saved.scope.slug, name: saved.name },
      }),
      saved,
    );
    await queryClient.invalidateQueries({ queryKey: orpc.skills.list.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
    onDone?.();
  };
}

export function PublishDialog({
  skill,
  onClose,
}: {
  skill: SkillDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const ref = { scope: skill.scope.slug, name: skill.name };
  const name = skill.name;
  const publish = useMutation(
    orpc.skills.publish.mutationOptions({
      onSuccess: useSkillMutationDone(onClose),
    }),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Publish {name}?</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Every scope can find it. No scope uses it until a person or the
              manager of the scope enables it.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        {publish.isError ? (
          <ErrorState
            message={t`The skill could not be published.`}
            onRetry={() => {
              publish.mutate(ref);
            }}
            isRetrying={publish.isPending}
          />
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            isPending={publish.isPending}
            onClick={() => {
              if (!publish.isPending) publish.mutate(ref);
            }}
          >
            <Trans>Publish</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function UnpublishDialog({
  skill,
  onClose,
}: {
  skill: SkillDto;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const ref = { scope: skill.scope.slug, name: skill.name };
  const name = skill.name;
  const unpublish = useMutation(
    orpc.skills.unpublish.mutationOptions({
      onSuccess: useSkillMutationDone(onClose),
    }),
  );
  const affected = skill.usedBy.map((used) => used.scope);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Trans>Unpublish {name}?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription>
            {affected.length === 0 ? (
              <Trans>
                No other scope uses it. Publishing it again enables it nowhere.
              </Trans>
            ) : (
              <Trans>
                These scopes lose it at once. Publishing it again does not
                enable it for them.
              </Trans>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {affected.length === 0 ? null : (
          <AlertDialogBody>
            <AffectedScopes scopes={affected} />
          </AlertDialogBody>
        )}
        {unpublish.isError ? (
          <ErrorState
            message={t`The skill could not be unpublished.`}
            onRetry={() => {
              unpublish.mutate(ref);
            }}
            isRetrying={unpublish.isPending}
          />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={unpublish.isPending}
            onClick={() => {
              if (!unpublish.isPending) unpublish.mutate(ref);
            }}
          >
            <Trans>Unpublish</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function EnableSkillDialog({
  skill,
  scopes,
  onClose,
}: {
  skill: SkillDto;
  scopes: ScopeDto[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const ids = { select: useId(), error: useId() };
  const name = skill.name;
  const enable = useMutation(
    orpc.skills.enable.mutationOptions({
      onSuccess: useSkillMutationDone(onClose),
    }),
  );
  const taken =
    enable.isError &&
    isDefinedError(enable.error) &&
    enable.error.code === "SKILL_NAME_TAKEN"
      ? enable.error.data
      : undefined;
  const folderTaken =
    enable.isError &&
    isDefinedError(enable.error) &&
    enable.error.code === "SKILL_FOLDER_TAKEN";
  const excluded = [
    skill.scope.id,
    ...skill.usedBy.map((used) => used.scope.id),
  ];
  const missing = checked && scopeId === null;
  const invalid = missing || taken !== undefined || folderTaken;
  useEffect(() => {
    if (taken !== undefined || folderTaken) {
      document.getElementById(ids.select)?.focus();
    }
  }, [taken, folderTaken, ids.select]);
  const submit = () => {
    if (enable.isPending) return;
    setChecked(true);
    if (scopeId === null) {
      document.getElementById(ids.select)?.focus();
      return;
    }
    enable.mutate({ scope: skill.scope.slug, name: skill.name, scopeId });
  };
  const targetName = scopes.find((scope) => scope.id === scopeId)?.name ?? "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <Trans>Enable {name}</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Agents in the scope can use the skill but not change it.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="enable-skill-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={ids.select}>
              <Trans>Scope</Trans>
            </FieldLabel>
            <ScopePicker
              id={ids.select}
              scopes={scopes}
              excludeIds={excluded}
              value={scopeId}
              disabled={enable.isPending}
              aria-invalid={invalid}
              aria-describedby={invalid ? ids.error : undefined}
              onValueChange={(value) => {
                setScopeId(value);
                if (enable.isError) enable.reset();
              }}
            />
            {missing ? (
              <FieldError id={ids.error}>
                <Trans>Select a scope.</Trans>
              </FieldError>
            ) : folderTaken ? (
              <FieldError id={ids.error}>
                <Trans>
                  {targetName} has an unsaved folder named {name}. Rename or
                  remove it first.
                </Trans>
              </FieldError>
            ) : taken === undefined ? null : (
              <FieldError id={ids.error}>
                <Trans>
                  {targetName} already has a skill named {name}.
                </Trans>{" "}
                <Link
                  to="/skills/$scope/$name"
                  params={{ scope: taken.scope, name: taken.name }}
                  className="underline underline-offset-4"
                >
                  <Trans>Open it</Trans>
                </Link>
              </FieldError>
            )}
          </Field>
        </form>
        {enable.isError && taken === undefined && !folderTaken ? (
          <ErrorState
            message={t`The skill could not be enabled.`}
            onRetry={submit}
            isRetrying={enable.isPending}
          />
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="enable-skill-form"
            isPending={enable.isPending}
          >
            <Trans>Enable</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
