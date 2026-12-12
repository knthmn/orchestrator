import { Trans } from "@lingui/react/macro";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import {
  AlertDialog,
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
import { Input } from "@/components/ui/input";
import { AgentTag, AGENT_TAG_MAX_LENGTH } from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";

export type TagAction = { tag: string; kind: "rename" | "delete" };

export function TagDialog({
  action: { tag, kind },
  onClose,
  onSaved,
  finalFocus,
}: {
  action: TagAction;
  onClose: () => void;
  onSaved: () => Promise<void>;
  finalFocus: () => HTMLElement | null;
}) {
  const [name, setName] = useState(tag);
  const [invalid, setInvalid] = useState(false);
  const fieldId = useId();
  const errorId = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const rename = useMutation(
    orpc.agents.renameTag.mutationOptions({ onSuccess: onSaved }),
  );
  const remove = useMutation(
    orpc.agents.deleteTag.mutationOptions({ onSuccess: onSaved }),
  );

  if (kind === "delete") {
    return (
      <AlertDialog
        open
        onOpenChange={(open) => {
          if (!open && !remove.isPending) onClose();
        }}
      >
        <AlertDialogContent finalFocus={finalFocus}>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              <Trans>Delete {tag}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                This removes the tag from every agent, including archived
                agents. Reports will no longer group those agents under this
                tag, even for past dates.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>The tag could not be deleted. Try again.</Trans>
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>
              <Trans>Cancel</Trans>
            </AlertDialogCancel>
            <Button
              variant="destructive"
              isPending={remove.isPending}
              onClick={() => {
                remove.mutate({ tag });
              }}
            >
              <Trans>Delete tag</Trans>
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !rename.isPending) onClose();
      }}
    >
      <DialogContent
        initialFocus={fieldRef}
        finalFocus={finalFocus}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle className="break-all">
            <Trans>Rename {tag}</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>
              This changes the tag on every agent, including archived agents,
              and in reports for all dates.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (rename.isPending) return;
            const parsed = AgentTag.safeParse(name);
            if (!parsed.success) {
              setInvalid(true);
              fieldRef.current?.focus();
              return;
            }
            rename.mutate({ from: tag, to: parsed.data });
          }}
        >
          <Field data-invalid={invalid}>
            <FieldLabel htmlFor={fieldId}>
              <Trans>New tag name</Trans>
            </FieldLabel>
            <Input
              ref={fieldRef}
              id={fieldId}
              value={name}
              disabled={rename.isPending}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalid}
              aria-describedby={invalid ? errorId : undefined}
              onChange={(event) => {
                setName(event.target.value);
                setInvalid(false);
                rename.reset();
              }}
            />
            {invalid ? (
              <FieldError id={errorId}>
                <Trans>
                  Enter a tag name of 1 to {AGENT_TAG_MAX_LENGTH} characters
                  using letters, digits, hyphens, underscores, colons or
                  slashes.
                </Trans>
              </FieldError>
            ) : null}
          </Field>
          {rename.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>The tag could not be renamed. Try again.</Trans>
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={rename.isPending}
              onClick={onClose}
            >
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" isPending={rename.isPending}>
              <Trans>Rename tag</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
