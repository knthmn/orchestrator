import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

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
import { OptionSelect } from "@/components/ui/option-select";
import { Textarea } from "@/components/ui/textarea";
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MemoryCategory,
  type MemoryEntryDto,
} from "@/definitions/memory.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { useCategoryLabels } from "@/hooks/useCategoryLabels";
import { orpc } from "@/lib/orpc";
import { randomUuid } from "@/lib/randomUuid";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

type Draft = { scopeId: string; category: MemoryCategory; content: string };

export function MemoryEntryDialog({
  entry,
  scopes,
  defaultScopeId,
  onClose,
}: {
  entry?: MemoryEntryDto | undefined;
  scopes: ScopeDto[];
  defaultScopeId?: string | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const { categoryName } = useCategoryLabels();
  const queryClient = useQueryClient();
  const initialScopeId =
    entry?.scopeId ??
    defaultScopeId ??
    scopes.find((scope) => scope.parentId === null)?.id ??
    "";
  const [draft, setDraft] = useState<Draft>(() => ({
    scopeId: initialScopeId,
    category: entry?.category ?? "fact",
    content: entry?.content ?? "",
  }));
  const [submitted, setSubmitted] = useState(false);
  const [newId, setNewId] = useState(() => randomUuid());
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const scopeRef = useRef<HTMLButtonElement>(null);
  const ids = {
    scope: useId(),
    scopeError: useId(),
    category: useId(),
    content: useId(),
    contentHint: useId(),
    contentError: useId(),
  };

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: orpc.memory.key() });
  const onSuccess = async () => {
    await refresh();
    onClose();
  };
  const onError = async (error: unknown) => {
    if (!isDefinedError(error)) return;
    await Promise.all([
      refresh(),
      queryClient.invalidateQueries({ queryKey: orpc.scopes.key() }),
    ]);
  };
  const create = useMutation(
    orpc.memory.create.mutationOptions({ onSuccess, onError }),
  );
  const update = useMutation(
    orpc.memory.update.mutationOptions({ onSuccess, onError }),
  );
  const save = entry === undefined ? create : update;
  const deleted =
    update.isError &&
    isDefinedError(update.error) &&
    update.error.code === "MEMORY_ENTRY_NOT_FOUND";
  const scopeGone =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "SCOPE_NOT_FOUND";
  useEffect(() => {
    if (scopeGone) scopeRef.current?.focus();
  }, [scopeGone]);
  const dirty =
    draft.scopeId !== initialScopeId ||
    draft.content !== (entry?.content ?? "") ||
    draft.category !== (entry?.category ?? "fact");

  const content = draft.content.trim();
  const numbers = new Intl.NumberFormat(i18n.locale);
  const maxLength = numbers.format(MEMORY_CONTENT_MAX_LENGTH);
  const contentError = !submitted
    ? undefined
    : content === ""
      ? t`Enter the text of the entry.`
      : content.length > MEMORY_CONTENT_MAX_LENGTH
        ? t`Shorten the text to ${maxLength} characters or fewer.`
        : undefined;
  const remaining = MEMORY_CONTENT_MAX_LENGTH - content.length;

  const edit = (next: Draft) => {
    setDraft(next);
    if (create.isError) setNewId(randomUuid());
  };

  const submit = () => {
    setSubmitted(true);
    if (content === "" || content.length > MEMORY_CONTENT_MAX_LENGTH) {
      contentRef.current?.focus();
      return;
    }
    const values = { category: draft.category, content };
    if (entry === undefined)
      create.mutate({ id: newId, scopeId: draft.scopeId, ...values });
    else
      update.mutate({
        entryId: entry.id,
        ...(draft.scopeId === entry.scopeId ? {} : { scopeId: draft.scopeId }),
        ...values,
      });
  };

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
            {entry === undefined ? t`Add memory entry` : t`Edit memory entry`}
          </DialogTitle>
          <DialogDescription>
            <Trans>
              The agents of the scope and the scopes below it find this entry
              when they search their memory.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <form
          id="memory-entry-form"
          className="space-y-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field data-invalid={scopeGone}>
            <FieldLabel htmlFor={ids.scope}>
              <Trans>Scope</Trans>
            </FieldLabel>
            <OptionSelect
              id={ids.scope}
              triggerRef={scopeRef}
              value={draft.scopeId}
              aria-invalid={scopeGone}
              aria-describedby={scopeGone ? ids.scopeError : undefined}
              options={scopeTree(scopes).map((node) => ({
                value: node.scope.id,
                label: scopeOptionLabel(node),
              }))}
              onValueChange={(scopeId) => {
                edit({ ...draft, scopeId });
                if (scopeGone) save.reset();
              }}
            />
            {scopeGone ? (
              <FieldError id={ids.scopeError}>
                <Trans>Someone deleted this scope. Choose another.</Trans>
              </FieldError>
            ) : null}
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.category}>
              <Trans>Category</Trans>
            </FieldLabel>
            <OptionSelect
              id={ids.category}
              value={draft.category}
              options={MemoryCategory.options.map((category) => ({
                value: category,
                label: categoryName(category),
              }))}
              onValueChange={(category) => {
                edit({ ...draft, category });
              }}
            />
          </Field>
          <Field data-invalid={contentError !== undefined}>
            <FieldLabel htmlFor={ids.content}>
              <Trans>Text</Trans>
            </FieldLabel>
            <Textarea
              ref={contentRef}
              id={ids.content}
              value={draft.content}
              rows={6}
              className="max-h-80"
              aria-invalid={contentError !== undefined}
              aria-describedby={
                contentError === undefined
                  ? ids.contentHint
                  : `${ids.contentError} ${ids.contentHint}`
              }
              onChange={(event) => {
                edit({ ...draft, content: event.target.value });
              }}
            />
            <FieldDescription id={ids.contentHint}>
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
            {contentError === undefined ? null : (
              <FieldError id={ids.contentError}>{contentError}</FieldError>
            )}
          </Field>
          {deleted ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>
                Someone deleted this entry. Copy your text and add it as a new
                entry.
              </Trans>
            </p>
          ) : scopeGone ? null : save.isError ? (
            <p role="alert" className="text-sm text-destructive">
              <Trans>The entry could not be saved. Try again.</Trans>
            </p>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="memory-entry-form"
            isPending={save.isPending}
          >
            {entry === undefined ? (
              <Trans>Add entry</Trans>
            ) : (
              <Trans>Save entry</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
