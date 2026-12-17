import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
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
import {
  SECRET_DESCRIPTION_MAX_LENGTH,
  SECRET_KEY_PATTERN,
  type SecretDto,
} from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";

export function SecretDialog({
  secret,
  onSaved,
  onClose,
}: {
  secret?: SecretDto | undefined;
  onSaved: (saved: SecretDto) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [key, setKey] = useState(secret?.key ?? "");
  const [description, setDescription] = useState(secret?.description ?? "");
  const [keyInvalid, setKeyInvalid] = useState(false);
  const [descriptionInvalid, setDescriptionInvalid] = useState(false);
  const ids = {
    key: useId(),
    keyHint: useId(),
    keyError: useId(),
    description: useId(),
    descriptionError: useId(),
  };

  const onSuccess = async (saved: SecretDto) => {
    await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
    onSaved(saved);
    onClose();
  };
  const create = useMutation(
    orpc.secrets.create.mutationOptions({ onSuccess }),
  );
  const update = useMutation(
    orpc.secrets.update.mutationOptions({ onSuccess }),
  );
  const save = secret === undefined ? create : update;

  const keyTaken =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "KEY_TAKEN";
  const keyError = keyInvalid
    ? t`Enter a key of 1 to 64 letters, digits, dots, dashes or underscores.`
    : keyTaken
      ? t`Another secret already has this key. Choose another key.`
      : undefined;
  const maxDescription = SECRET_DESCRIPTION_MAX_LENGTH;
  const descriptionError = descriptionInvalid
    ? t`Enter a description of at most ${maxDescription} characters.`
    : undefined;
  const otherError =
    save.isError && !keyTaken
      ? t`The secret could not be saved. Try again.`
      : undefined;

  const submit = () => {
    const trimmedKey = key.trim();
    const trimmedDescription = description.trim();
    const badKey = secret === undefined && !SECRET_KEY_PATTERN.test(trimmedKey);
    const badDescription = trimmedDescription.length > maxDescription;
    setKeyInvalid(badKey);
    setDescriptionInvalid(badDescription);
    if (badKey || badDescription) return;
    if (secret === undefined) {
      create.mutate({ key: trimmedKey, description: trimmedDescription });
    } else {
      update.mutate({ secretId: secret.id, description: trimmedDescription });
    }
  };

  const secretKey = secret?.key ?? "";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {secret === undefined ? t`New secret` : t`Edit ${secretKey}`}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form
            id="secret-form"
            className="space-y-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {secret === undefined ? (
              <Field data-invalid={keyError !== undefined}>
                <FieldLabel htmlFor={ids.key}>
                  <Trans>Key</Trans>
                </FieldLabel>
                <Input
                  id={ids.key}
                  value={key}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={keyError !== undefined}
                  aria-describedby={
                    keyError === undefined
                      ? ids.keyHint
                      : `${ids.keyHint} ${ids.keyError}`
                  }
                  onChange={(event) => {
                    setKey(event.target.value);
                    save.reset();
                  }}
                />
                <FieldDescription id={ids.keyHint}>
                  <Trans>
                    For example github or notion. Keys are unique and cannot
                    change later.
                  </Trans>
                </FieldDescription>
                {keyError === undefined ? null : (
                  <FieldError id={ids.keyError}>{keyError}</FieldError>
                )}
              </Field>
            ) : null}
            <Field data-invalid={descriptionError !== undefined}>
              <FieldLabel htmlFor={ids.description}>
                <Trans>Description</Trans>
              </FieldLabel>
              <Input
                id={ids.description}
                value={description}
                autoComplete="off"
                aria-invalid={descriptionError !== undefined}
                aria-describedby={
                  descriptionError === undefined
                    ? undefined
                    : ids.descriptionError
                }
                onChange={(event) => {
                  setDescription(event.target.value);
                }}
              />
              <FieldDescription>
                <Trans>
                  Describe what this credential is for. Do not enter its value
                  here.
                </Trans>
              </FieldDescription>
              {descriptionError === undefined ? null : (
                <FieldError id={ids.descriptionError}>
                  {descriptionError}
                </FieldError>
              )}
            </Field>
            {otherError === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {otherError}
              </p>
            )}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" form="secret-form" isPending={save.isPending}>
            {secret === undefined ? (
              <Trans>Create secret</Trans>
            ) : (
              <Trans>Save secret</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
