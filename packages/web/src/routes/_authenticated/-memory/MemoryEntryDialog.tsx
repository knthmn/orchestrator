import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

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
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MemoryCategory,
  type MemoryEntryDto,
} from "@/definitions/memory.defn";
import { orpc } from "@/lib/orpc";
import { randomUuid } from "@/lib/randomUuid";

import { useCategoryLabels } from "./useCategoryLabels";

type Draft = { category: MemoryCategory; content: string };

export function MemoryEntryDialog({
  entry,
  onClose,
}: {
  entry?: MemoryEntryDto | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const { categoryName } = useCategoryLabels();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(() => ({
    category: entry?.category ?? "fact",
    content: entry?.content ?? "",
  }));
  const [submitted, setSubmitted] = useState(false);
  const [newId, setNewId] = useState(() => randomUuid());
  const contentRef = useRef<HTMLTextAreaElement>(null);
  const ids = {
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
  const create = useMutation(orpc.memory.create.mutationOptions({ onSuccess }));
  const update = useMutation(
    orpc.memory.update.mutationOptions({
      onSuccess,
      onError: async (error) => {
        if (isDefinedError(error)) await refresh();
      },
    }),
  );
  const save = entry === undefined ? create : update;
  const deleted =
    update.isError &&
    isDefinedError(update.error) &&
    update.error.code === "MEMORY_ENTRY_NOT_FOUND";
  const dirty =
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
    if (entry === undefined) create.mutate({ id: newId, ...values });
    else update.mutate({ entryId: entry.id, ...values });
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
              All agents find this entry when they search their memory.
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
          <Field>
            <FieldLabel htmlFor={ids.category}>
              <Trans>Category</Trans>
            </FieldLabel>
            <NativeSelect
              id={ids.category}
              value={draft.category}
              onChange={(event) => {
                edit({
                  ...draft,
                  category: MemoryCategory.parse(event.target.value),
                });
              }}
            >
              {MemoryCategory.options.map((category) => (
                <option key={category} value={category}>
                  {categoryName(category)}
                </option>
              ))}
            </NativeSelect>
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
          ) : save.isError ? (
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
