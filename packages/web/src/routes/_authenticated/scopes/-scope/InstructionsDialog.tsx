import { Plural, Trans } from "@lingui/react/macro";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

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
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  SCOPE_INSTRUCTIONS_MAX_LENGTH,
  type ScopeDto,
} from "@/definitions/scope.defn";
import { client, orpc } from "@/lib/orpc";

export type TextTarget =
  | { kind: "organization"; instructions: string }
  | { kind: "instructions" | "trust"; scope: ScopeDto };

function initialText(target: TextTarget) {
  if (target.kind === "organization") return target.instructions;
  return target.kind === "trust"
    ? target.scope.trustPolicy
    : target.scope.instructions;
}

async function saveText(target: TextTarget, text: string) {
  if (target.kind === "organization") {
    await client.scopes.setOrganizationInstructions({ instructions: text });
  } else if (target.kind === "trust") {
    await client.scopes.setTrustPolicy({
      scopeId: target.scope.id,
      trustPolicy: text,
    });
  } else {
    await client.scopes.setInstructions({
      scopeId: target.scope.id,
      instructions: text,
    });
  }
}

export function InstructionsDialog({
  target,
  onClose,
  onSaved,
}: {
  target: TextTarget;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const original = initialText(target);
  const [text, setText] = useState(original);
  const [tooLong, setTooLong] = useState(false);
  const ids = { text: useId(), hint: useId(), error: useId() };
  const textarea = useRef<HTMLTextAreaElement>(null);
  const save = useMutation({
    mutationFn: (value: string) => saveText(target, value),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
      onSaved();
      onClose();
    },
  });
  const trust = target.kind === "trust";
  const max = SCOPE_INSTRUCTIONS_MAX_LENGTH;
  const length = text.trim().length;
  const left = max - length;
  const scopeName = target.kind === "organization" ? "" : target.scope.name;
  const dirty = text !== original;
  const [announced, setAnnounced] = useState(left);
  useEffect(() => {
    const timer = setTimeout(() => {
      setAnnounced(left);
    }, ANNOUNCE_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [left]);

  return (
    <Dialog
      open
      disablePointerDismissal={dirty}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {target.kind === "organization" ? (
              <Trans>Organization instructions</Trans>
            ) : trust ? (
              <Trans>Trust policy for {scopeName}</Trans>
            ) : (
              <Trans>Instructions for {scopeName}</Trans>
            )}
          </DialogTitle>
          <DialogDescription>
            {target.kind === "organization" ? (
              <Trans>
                Every agent follows these, before the instructions of its scope.
              </Trans>
            ) : trust ? (
              <Trans>
                Whose requests agents of {scopeName} follow, on which topics,
                and what they share with other scopes. It grants no access.
              </Trans>
            ) : (
              <Trans>
                Every agent of {scopeName} follows these, after the organization
                instructions.
              </Trans>
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          id="instructions-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (length > max) {
              setTooLong(true);
              textarea.current?.focus();
              return;
            }
            setTooLong(false);
            save.mutate(text.trim());
          }}
        >
          <Field data-invalid={tooLong}>
            <FieldLabel htmlFor={ids.text}>
              {trust ? (
                <Trans>Trust policy</Trans>
              ) : (
                <Trans>Instructions</Trans>
              )}
            </FieldLabel>
            <Textarea
              ref={textarea}
              id={ids.text}
              rows={12}
              className="field-sizing-fixed max-h-[50svh] min-w-0 overflow-y-auto break-words"
              value={text}
              aria-invalid={tooLong}
              aria-describedby={tooLong ? `${ids.error} ${ids.hint}` : ids.hint}
              onChange={(event) => {
                setText(event.target.value);
              }}
            />
            {tooLong ? (
              <FieldError id={ids.error}>
                {trust ? (
                  <Trans>
                    Shorten the trust policy to {max} characters or fewer.
                  </Trans>
                ) : (
                  <Trans>
                    Shorten the instructions to {max} characters or fewer.
                  </Trans>
                )}
              </FieldError>
            ) : null}
            <FieldDescription id={ids.hint}>
              <CharactersLeft left={left} />
            </FieldDescription>
            <p role="status" className="sr-only">
              <CharactersLeft left={announced} />
            </p>
          </Field>
          {save.isError ? (
            <ErrorState
              message={
                trust ? (
                  <Trans>The trust policy could not be saved.</Trans>
                ) : (
                  <Trans>The instructions could not be saved.</Trans>
                )
              }
              onRetry={() => {
                if (length <= max) save.mutate(text.trim());
              }}
              isRetrying={save.isPending}
            />
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="instructions-form"
            isPending={save.isPending}
          >
            {trust ? (
              <Trans>Save trust policy</Trans>
            ) : (
              <Trans>Save instructions</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ANNOUNCE_DELAY_MS = 1000;

function CharactersLeft({ left }: { left: number }) {
  const over = -left;
  return left >= 0 ? (
    <Plural value={left} one="# character left" other="# characters left" />
  ) : (
    <Plural
      value={over}
      one="# character too many"
      other="# characters too many"
    />
  );
}
