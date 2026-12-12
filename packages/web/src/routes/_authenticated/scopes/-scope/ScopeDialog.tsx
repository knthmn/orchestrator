import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { AgentAvatar } from "@/components/agent/AgentAvatar";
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
import { Input } from "@/components/ui/input";
import {
  SCOPE_COLORS,
  SCOPE_NAME_MAX_LENGTH,
  type ScopeColor,
  type ScopeDto,
} from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

export function ScopeDialog({
  scope,
  parent,
  onClose,
  onSaved,
}: {
  scope?: ScopeDto | undefined;
  parent?: ScopeDto | undefined;
  onClose: () => void;
  onSaved: (scope: ScopeDto) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [name, setName] = useState(scope?.name ?? "");
  const [color, setColor] = useState<ScopeColor | undefined>(scope?.color);
  const colorLabels: Record<ScopeColor, string> = {
    gray: t`Gray`,
    violet: t`Violet`,
    pink: t`Pink`,
    teal: t`Teal`,
    olive: t`Olive`,
    sand: t`Sand`,
  };
  const [invalid, setInvalid] = useState<string>();
  const ids = {
    name: useId(),
    error: useId(),
    color: useId(),
    colorHint: useId(),
  };
  const nameInput = useRef<HTMLInputElement>(null);

  const onSuccess = async (saved: ScopeDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
    onSaved(saved);
    onClose();
  };
  const create = useMutation(orpc.scopes.create.mutationOptions({ onSuccess }));
  const rename = useMutation(orpc.scopes.update.mutationOptions({ onSuccess }));
  const save = scope === undefined ? create : rename;

  const nameTaken =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "NAME_TAKEN";
  const error =
    invalid ??
    (nameTaken
      ? t`Another scope in the same place has this name. Choose another name.`
      : undefined);
  const max = SCOPE_NAME_MAX_LENGTH;
  const scopeName = scope?.name ?? "";
  const scopeSlug = scope?.slug ?? "";
  const parentName = parent?.name ?? "";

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
            {scope === undefined ? t`New scope` : t`Rename ${scopeName}`}
          </DialogTitle>
          <DialogDescription>
            {scope === undefined ? (
              <Trans>
                The scope goes under {parentName}. Agents address it by a short
                name made from this one, which stays when you rename it.
              </Trans>
            ) : (
              <Trans>Agents keep addressing it by @{scopeSlug}.</Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          id="scope-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = name.trim();
            const problem =
              trimmed === ""
                ? t`Enter a name for the scope.`
                : trimmed.length > max
                  ? t`Shorten the name to ${max} characters or fewer.`
                  : undefined;
            setInvalid(problem);
            if (problem !== undefined) {
              nameInput.current?.focus();
              return;
            }
            if (scope !== undefined) {
              rename.mutate({ scopeId: scope.id, name: trimmed, color });
            } else if (parent !== undefined) {
              create.mutate({ parentId: parent.id, name: trimmed, color });
            }
          }}
        >
          <Field data-invalid={error !== undefined}>
            <FieldLabel htmlFor={ids.name}>
              <Trans>Name</Trans>
            </FieldLabel>
            <Input
              ref={nameInput}
              id={ids.name}
              value={name}
              autoComplete="off"
              aria-invalid={error !== undefined}
              aria-describedby={error === undefined ? undefined : ids.error}
              onChange={(event) => {
                setName(event.target.value);
                if (nameTaken) save.reset();
              }}
            />
            {error === undefined ? null : (
              <FieldError id={ids.error}>{error}</FieldError>
            )}
          </Field>
          <div className="mt-4">
            <p id={ids.color} className="text-sm font-medium">
              <Trans>Color</Trans>
            </p>
            <div
              role="radiogroup"
              aria-labelledby={ids.color}
              aria-describedby={ids.colorHint}
              className="mt-2 flex flex-wrap gap-2"
            >
              {SCOPE_COLORS.map((option) => (
                <label
                  key={option}
                  className="flex cursor-pointer items-center gap-1.5 rounded-md border border-input px-2 py-1 text-sm has-checked:border-foreground has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
                >
                  <input
                    type="radio"
                    name="scope-color"
                    value={option}
                    checked={color === option}
                    onChange={() => {
                      setColor(option);
                    }}
                    className="sr-only"
                  />
                  <AgentAvatar icon="general" color={option} size={20} />
                  {colorLabels[option]}
                </label>
              ))}
            </div>
            <p
              id={ids.colorHint}
              className="mt-2 text-xs text-muted-foreground"
            >
              <Trans>Agents of this scope show this color.</Trans>
            </p>
          </div>
          {save.isError && !nameTaken ? (
            <p role="alert" className="mt-4 text-sm text-destructive">
              <Trans>The scope could not be saved. Try again.</Trans>
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" form="scope-form" isPending={save.isPending}>
            {scope === undefined ? (
              <Trans>Create scope</Trans>
            ) : (
              <Trans>Save name</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
