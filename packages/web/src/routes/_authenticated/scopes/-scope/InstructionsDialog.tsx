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
import { orpc } from "@/lib/orpc";

export function InstructionsDialog({
  scope,
  onClose,
  onSaved,
}: {
  scope: ScopeDto;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(scope.instructions);
  const [tooLong, setTooLong] = useState(false);
  const ids = { text: useId(), hint: useId(), error: useId() };
  const textarea = useRef<HTMLTextAreaElement>(null);
  const save = useMutation(
    orpc.scopes.setInstructions.mutationOptions({
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: orpc.scopes.key() });
        onSaved();
        onClose();
      },
    }),
  );
  const max = SCOPE_INSTRUCTIONS_MAX_LENGTH;
  const length = text.trim().length;
  const left = max - length;
  const scopeName = scope.name;
  const dirty = text !== scope.instructions;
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
            <Trans>Instructions for {scopeName}</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Agents of this scope and the scopes below see this in every
              prompt, after the instructions of the scopes above.
            </Trans>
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
            save.mutate({ scopeId: scope.id, instructions: text.trim() });
          }}
        >
          <Field data-invalid={tooLong}>
            <FieldLabel htmlFor={ids.text}>
              <Trans>Instructions</Trans>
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
                <Trans>
                  Shorten the instructions to {max} characters or fewer.
                </Trans>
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
              message={<Trans>The instructions could not be saved.</Trans>}
              onRetry={() => {
                if (length <= max)
                  save.mutate({ scopeId: scope.id, instructions: text.trim() });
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
            <Trans>Save instructions</Trans>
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
