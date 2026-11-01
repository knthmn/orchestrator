import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  MemoryCategory,
  type MemoryEntryDto,
  type MemoryWriterDto,
} from "@/definitions/memory.defn";
import { orpc } from "@/lib/orpc";

import { MemoryEntryDialog } from "./MemoryEntryDialog";
import { useCategoryLabels } from "./useCategoryLabels";

type MemorySearch = { query: string; category: MemoryCategory | undefined };

export function MemoryPage({
  query,
  category,
  onSearch,
}: MemorySearch & { onSearch: (search: MemorySearch) => void }) {
  const { t } = useLingui();
  const { categoryName, categoryHeading } = useCategoryLabels();
  const ids = { query: useId(), category: useId() };
  const [draftQuery, setDraftQuery] = useState(query);
  const [shownQuery, setShownQuery] = useState(query);
  if (query !== shownQuery) {
    setShownQuery(query);
    setDraftQuery(query);
  }
  const [editing, setEditing] = useState<MemoryEntryDto | "new" | undefined>();
  const [deleting, setDeleting] = useState<MemoryEntryDto | undefined>();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const list = useQuery(
    orpc.memory.list.queryOptions({
      input: {
        ...(query === "" ? {} : { query }),
        ...(category === undefined ? {} : { category }),
      },
    }),
  );
  const entries = list.data?.entries ?? [];
  const entryCount = entries.length;
  const filtered = query !== "" || category !== undefined;
  const groups = MemoryCategory.options
    .map((item) => ({
      category: item,
      entries: entries.filter((entry) => entry.category === item),
    }))
    .filter((group) => group.entries.length > 0);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">
          <Trans>Memory</Trans>
        </h1>
        <Button
          ref={addButtonRef}
          onClick={() => {
            setEditing("new");
          }}
        >
          <Trans>Add entry</Trans>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        <Trans>
          What all agents remember: your preferences, conventions, lessons from
          failures and other facts. Agents search it with their memory tools.
        </Trans>
      </p>
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch({ query: draftQuery.trim(), category });
        }}
      >
        <div className="min-w-48 flex-1 space-y-1">
          <Label htmlFor={ids.query}>
            <Trans>Search</Trans>
          </Label>
          <Input
            id={ids.query}
            type="search"
            value={draftQuery}
            onChange={(event) => {
              setDraftQuery(event.target.value);
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.category}>
            <Trans>Category</Trans>
          </Label>
          <NativeSelect
            id={ids.category}
            className="w-auto"
            value={category ?? ""}
            onChange={(event) => {
              const value = event.target.value;
              onSearch({
                query: draftQuery.trim(),
                category:
                  value === "" ? undefined : MemoryCategory.parse(value),
              });
            }}
          >
            <option value="">{t`All categories`}</option>
            {MemoryCategory.options.map((item) => (
              <option key={item} value={item}>
                {categoryName(item)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" variant="outline">
          <Trans>Search memory</Trans>
        </Button>
      </form>
      <p role="status" className="sr-only">
        {list.isSuccess ? (
          <Plural
            value={entryCount}
            _0="No entries"
            one="# entry"
            other="# entries"
          />
        ) : null}
      </p>
      {list.data?.hasMore !== true ? null : query !== "" ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            Only the {entryCount} best matches show. Use more specific words.
          </Trans>
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          <Trans>
            Only the newest {entryCount} entries show. Search or choose a
            category to find older ones.
          </Trans>
        </p>
      )}
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The memory could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Loading the memory</Trans>
        </p>
      ) : entries.length === 0 ? (
        filtered ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No entries match this search.</Trans>{" "}
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => {
                setDraftQuery("");
                onSearch({ query: "", category: undefined });
              }}
            >
              <Trans>Show all entries</Trans>
            </Button>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No memory yet. Agents save what they learn here as they work. Add
              an entry to tell every agent something, such as a preference.
            </Trans>
          </p>
        )
      ) : (
        groups.map((group) => (
          <section
            key={group.category}
            aria-labelledby={`memory-${group.category}`}
            className="space-y-2"
          >
            <h2
              id={`memory-${group.category}`}
              className="text-sm font-medium text-muted-foreground"
            >
              {categoryHeading(group.category)}
            </h2>
            <ul className="divide-y rounded-md border">
              {group.entries.map((entry) => (
                <li key={entry.id}>
                  <MemoryEntry
                    entry={entry}
                    onEdit={() => {
                      setEditing(entry);
                    }}
                    onDelete={() => {
                      setDeleting(entry);
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {editing === undefined ? null : (
        <MemoryEntryDialog
          entry={editing === "new" ? undefined : editing}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
      {deleting === undefined ? null : (
        <DeleteEntryDialog
          entry={deleting}
          onClose={() => {
            setDeleting(undefined);
          }}
          onDeleted={() => {
            setDeleting(undefined);
            requestAnimationFrame(() => {
              addButtonRef.current?.focus();
            });
          }}
        />
      )}
    </div>
  );
}

function MemoryEntry({
  entry,
  onEdit,
  onDelete,
}: {
  entry: MemoryEntryDto;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { i18n } = useLingui();
  const contentId = useId();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(entry.updatedAt);
  return (
    <article className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p id={contentId} className="text-sm break-words whitespace-pre-wrap">
          {entry.content}
        </p>
        <p className="text-xs text-muted-foreground">
          {entry.updatedBy === null ? (
            <Trans>Updated {time}</Trans>
          ) : (
            <Trans>
              Updated by <Writer writer={entry.updatedBy} />, {time}
            </Trans>
          )}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-describedby={contentId}
          onClick={onEdit}
        >
          <Trans>Edit entry</Trans>
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-describedby={contentId}
          onClick={onDelete}
        >
          <Trans>Delete entry</Trans>
        </Button>
      </div>
    </article>
  );
}

function Writer({ writer }: { writer: MemoryWriterDto }) {
  return writer.type === "agent" ? (
    <Link
      to="/agents/$agentId"
      params={{ agentId: writer.agentId }}
      className="underline"
    >
      {writer.name}
    </Link>
  ) : (
    <span>{writer.name}</span>
  );
}

function DeleteEntryDialog({
  entry,
  onClose,
  onDeleted,
}: {
  entry: MemoryEntryDto;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const queryClient = useQueryClient();
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: orpc.memory.key() });
    onDeleted();
  };
  const remove = useMutation(
    orpc.memory.remove.mutationOptions({
      onSuccess: done,
      onError: async (error) => {
        if (isDefinedError(error) && error.code === "MEMORY_ENTRY_NOT_FOUND")
          await done();
      },
    }),
  );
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
            <Trans>Delete this memory entry?</Trans>
          </AlertDialogTitle>
          <AlertDialogDescription className="max-h-60 overflow-y-auto break-words whitespace-pre-wrap">
            {entry.content}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError ? (
          <p role="alert" className="text-sm text-destructive">
            <Trans>The entry could not be deleted. Try again.</Trans>
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Keep entry</Trans>
          </AlertDialogCancel>
          <Button
            variant="destructive"
            isPending={remove.isPending}
            onClick={() => {
              remove.mutate({ entryId: entry.id });
            }}
          >
            <Trans>Delete entry</Trans>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
