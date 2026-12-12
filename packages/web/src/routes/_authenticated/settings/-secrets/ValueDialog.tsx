import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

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
import {
  SECRET_VALUE_MAX_LENGTH,
  SECRET_VALUE_MIN_LENGTH,
  type SecretDto,
} from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";

export function ValueDialog({
  secret,
  onClose,
  onSaved,
}: {
  secret: SecretDto;
  onClose: () => void;
  onSaved: (key: string) => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [value, setValue] = useState("");
  const [invalid, setInvalid] = useState(false);
  const ids = { value: useId(), hint: useId(), error: useId() };
  const key = secret.key;
  const replacing = secret.valueSetAt !== null;

  const save = useMutation(
    orpc.secrets.setValue.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.secrets.key() });
        onSaved(key);
      },
      onSettled: () => {
        setValue("");
      },
    }),
  );

  const min = SECRET_VALUE_MIN_LENGTH;
  const max = SECRET_VALUE_MAX_LENGTH;
  const error = invalid
    ? t`Enter a value of ${min} to ${max} characters.`
    : undefined;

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
            {replacing ? t`Replace value of ${key}` : t`Set value of ${key}`}
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Stored encrypted and never shown again. Agents with access receive
              the real value and can copy it.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id="secret-value-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = value.trim();
              const bad = trimmed.length < min || trimmed.length > max;
              setInvalid(bad);
              if (!bad) save.mutate({ secretId: secret.id, value: trimmed });
            }}
          >
            <Field data-invalid={error !== undefined}>
              <FieldLabel htmlFor={ids.value}>
                <Trans>Value</Trans>
              </FieldLabel>
              <Input
                id={ids.value}
                type="password"
                value={value}
                autoComplete="new-password"
                spellCheck={false}
                aria-invalid={error !== undefined}
                aria-describedby={
                  error === undefined ? ids.hint : `${ids.hint} ${ids.error}`
                }
                onChange={(event) => {
                  setValue(event.target.value);
                }}
              />
              <FieldDescription id={ids.hint}>
                {replacing ? (
                  <Trans>The new value replaces the stored one.</Trans>
                ) : (
                  <Trans>Paste the token or password.</Trans>
                )}
              </FieldDescription>
              {error === undefined ? null : (
                <FieldError id={ids.error}>{error}</FieldError>
              )}
            </Field>
            {save.isError ? (
              <p role="alert" className="mt-4 text-sm text-destructive">
                <Trans>The value could not be saved. Enter it again.</Trans>
              </p>
            ) : null}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button
            type="submit"
            form="secret-value-form"
            isPending={save.isPending}
          >
            <Trans>Save value</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
