import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useRef, useState } from "react";

import { Page, PageHeader } from "@/components/page/Page";
import { ScopeLink } from "@/components/scope/ScopeLink";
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
import { FilterSelect } from "@/components/ui/option-select";
import {
  MemoryCategory,
  type MemoryEntryDto,
  type MemoryWriterDto,
} from "@/definitions/memory.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { useCategoryLabels } from "@/hooks/useCategoryLabels";
import { orpc } from "@/lib/orpc";
import { scopeOptionLabel, scopeTree } from "@/lib/scopeTree";

import { MemoryEntryDialog } from "./MemoryEntryDialog";

type MemorySearch = {
  query: string;
  category: MemoryCategory | undefined;
  scope: string | undefined;
};

export function MemoryPage({
  query,
  category,
  scope,
  onSearch,
}: MemorySearch & { onSearch: (search: MemorySearch) => void }) {
  const { t } = useLingui();
  const { categoryName, categoryHeading } = useCategoryLabels();
  const ids = { query: useId(), category: useId(), scope: useId() };
  const [draftQuery, setDraftQuery] = useState(query);
  const [shownQuery, setShownQuery] = useState(query);
  if (query !== shownQuery) {
    setShownQuery(query);
    setDraftQuery(query);
  }
  const [editing, setEditing] = useState<MemoryEntryDto | "new" | undefined>();
  const [deleting, setDeleting] = useState<MemoryEntryDto | undefined>();
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const scopes = useQuery(orpc.scopes.list.queryOptions());
  const scopeList = scopes.data?.scopes ?? [];
  const scopeNodes = scopeTree(scopeList);
  const scopeId =
    scope === undefined
      ? undefined
      : scopeList.find((item) => item.slug === scope)?.id;
  const unknownScope =
    scope !== undefined && scopes.isSuccess && scopeId === undefined;
  const listShown = scope === undefined || scopeId !== undefined;
  const list = useQuery({
    ...orpc.memory.list.queryOptions({
      input: {
        ...(query === "" ? {} : { query }),
        ...(category === undefined ? {} : { category }),
        ...(scopeId === undefined ? {} : { scopeId }),
      },
    }),
    enabled: listShown,
  });
  const entries = list.data?.entries ?? [];
  const entryCount = entries.length;
  const filtered =
    query !== "" || category !== undefined || scopeId !== undefined;
  const groups = MemoryCategory.options
    .map((item) => ({
      category: item,
      entries: entries.filter((entry) => entry.category === item),
    }))
    .filter((group) => group.entries.length > 0);

  return (
    <Page>
      <PageHeader
        title={<Trans>Memory</Trans>}
        description={
          <Trans>
            What agents remember: your preferences, conventions, lessons from
            failures and other facts. Each entry belongs to a scope. The agents
            of that scope and the scopes below it search it with their memory
            tools.
          </Trans>
        }
        actions={
          <Button
            ref={addButtonRef}
            disabled={!scopes.isSuccess}
            onClick={() => {
              setEditing("new");
            }}
          >
            <Trans>Add entry</Trans>
          </Button>
        }
      />
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSearch({ query: draftQuery.trim(), category, scope });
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
          <FilterSelect
            id={ids.category}
            className="w-auto min-w-40"
            value={category}
            allLabel={t`All categories`}
            options={MemoryCategory.options.map((item) => ({
              value: item,
              label: categoryName(item),
            }))}
            onValueChange={(value) => {
              onSearch({ query: draftQuery.trim(), category: value, scope });
            }}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={ids.scope}>
            <Trans>Scope</Trans>
          </Label>
          <FilterSelect
            id={ids.scope}
            className="w-auto min-w-40"
            value={scopeId === undefined && !unknownScope ? undefined : scope}
            allLabel={t`All scopes`}
            options={[
              ...scopeNodes.map((node) => ({
                value: node.scope.slug,
                label: scopeOptionLabel(node),
              })),
              ...(unknownScope && scope !== undefined
                ? [{ value: scope, label: t`Unknown scope ${scope}` }]
                : []),
            ]}
            onValueChange={(value) => {
              onSearch({ query: draftQuery.trim(), category, scope: value });
            }}
          />
        </div>
        <Button type="submit" variant="outline">
          <Trans>Search memory</Trans>
        </Button>
      </form>
      <p role="status" className="sr-only">
        {listShown && list.isSuccess ? (
          <Plural
            value={entryCount}
            _0="No entries"
            one="# entry"
            other="# entries"
          />
        ) : null}
      </p>
      {!listShown || list.data?.hasMore !== true ? null : query !== "" ? (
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
      {scopes.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The scopes could not be loaded. Reload the page.</Trans>
        </p>
      ) : null}
      {list.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The memory could not be loaded. Reload the page.</Trans>
        </p>
      ) : scope !== undefined && scopes.isError ? null : unknownScope ? (
        <p className="text-sm text-muted-foreground">
          <Trans>No scope has the slug {scope}.</Trans>{" "}
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => {
              setDraftQuery("");
              onSearch({ query: "", category: undefined, scope: undefined });
            }}
          >
            <Trans>Show all entries</Trans>
          </Button>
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
                onSearch({ query: "", category: undefined, scope: undefined });
              }}
            >
              <Trans>Show all entries</Trans>
            </Button>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No memory yet. Agents save what they learn here as they work. Add
              an entry to tell the agents of a scope something, such as a
              preference.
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
                    canEdit={scopes.isSuccess}
                    scope={scopeList.find((item) => item.id === entry.scopeId)}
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
          scopes={scopeList}
          defaultScopeId={scopeId}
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
    </Page>
  );
}

function MemoryEntry({
  entry,
  canEdit,
  scope,
  onEdit,
  onDelete,
}: {
  entry: MemoryEntryDto;
  canEdit: boolean;
  scope: ScopeDto | undefined;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { i18n } = useLingui();
  const contentId = useId();
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(entry.updatedAt);
  const updated =
    entry.updatedBy === null ? (
      <Trans>Updated {time}</Trans>
    ) : (
      <Trans>
        Updated by <Writer writer={entry.updatedBy} />, {time}
      </Trans>
    );
  return (
    <article className="flex flex-wrap items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p id={contentId} className="text-sm break-words whitespace-pre-wrap">
          {entry.content}
        </p>
        <p className="text-xs text-muted-foreground">
          {scope === undefined ? (
            updated
          ) : (
            <Trans>
              Scope <ScopeLink scope={scope} /> · {updated}
            </Trans>
          )}
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-describedby={contentId}
          disabled={!canEdit}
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
