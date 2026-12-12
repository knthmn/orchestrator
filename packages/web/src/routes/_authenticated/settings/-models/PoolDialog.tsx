import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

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
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  MODEL_CONNECTION_KINDS,
  MODEL_SUPPLIERS,
  type ModelConnectionDto,
  type ModelDto,
  type ModelSupplier,
} from "@/definitions/modelConnection.defn";
import {
  type ModelPoolDto,
  POOL_ENTRIES_MAX,
  POOL_NAME_MAX_LENGTH,
  type PoolEntry,
  PoolEntryTarget,
} from "@/definitions/modelPool.defn";
import { orpc } from "@/lib/orpc";
import { randomUuid } from "@/lib/randomUuid";

import { targetConnections, usePoolEntryLabels } from "./poolLabels";

type DraftEntry = PoolEntry & { key: string };

function keyed(entry: PoolEntry): DraftEntry {
  return { ...entry, key: randomUuid() };
}

function targetValue(target: PoolEntryTarget): string {
  return target.kind === "connection"
    ? `connection:${target.connectionId}`
    : `supplier:${target.supplier}`;
}

function parseTarget(value: string): PoolEntryTarget | undefined {
  const [kind, id] = value.split(":");
  const parsed = PoolEntryTarget.safeParse(
    kind === "supplier"
      ? { kind, supplier: id }
      : { kind: "connection", connectionId: id },
  );
  return parsed.success ? parsed.data : undefined;
}

function modelsOf(
  connections: readonly ModelConnectionDto[],
  target: PoolEntryTarget,
): ModelDto[] {
  const byId = new Map<string, ModelDto>();
  for (const connection of targetConnections(connections, target)) {
    for (const model of connection.models) {
      const known = byId.get(model.id);
      byId.set(
        model.id,
        known === undefined
          ? model
          : {
              ...known,
              thinkingLevels: [
                ...new Set([...known.thinkingLevels, ...model.thinkingLevels]),
              ],
            },
      );
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function suppliers(connections: readonly ModelConnectionDto[]) {
  return [
    ...new Set(
      connections
        .filter((item) => item.models.length > 0)
        .map((item) => MODEL_CONNECTION_KINDS[item.kind].supplier),
    ),
  ];
}

export function PoolDialog({
  pool,
  connections,
  onClose,
}: {
  pool?: ModelPoolDto | undefined;
  connections: readonly ModelConnectionDto[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const usable = connections.filter((item) => item.models.length > 0);
  const [name, setName] = useState(pool?.name ?? "");
  const [entries, setEntries] = useState<DraftEntry[]>(() =>
    (pool?.entries ?? []).map(keyed),
  );
  const [nameInvalid, setNameInvalid] = useState(false);
  const [entriesInvalid, setEntriesInvalid] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const ids = {
    name: useId(),
    nameError: useId(),
    entriesError: useId(),
  };

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: orpc.modelPools.list.queryKey(),
    });
  const onSuccess = (data: { pools: ModelPoolDto[] }) => {
    queryClient.setQueryData(orpc.modelPools.list.queryKey(), data);
    onClose();
  };
  const create = useMutation(
    orpc.modelPools.create.mutationOptions({ onSuccess }),
  );
  const update = useMutation(
    orpc.modelPools.update.mutationOptions({
      onSuccess,
      onError: (error) => {
        if (isDefinedError(error) && error.code === "POOL_NOT_FOUND") {
          void refresh();
        }
      },
    }),
  );
  const save = pool === undefined ? create : update;
  const errorCode =
    save.error !== null && isDefinedError(save.error)
      ? save.error.code
      : undefined;

  const maxName = POOL_NAME_MAX_LENGTH;
  const nameError = nameInvalid
    ? t`Enter a name of 1 to ${maxName} characters.`
    : errorCode === "NAME_TAKEN"
      ? t`Another pool already has this name. Choose another name.`
      : undefined;
  const entriesError = entriesInvalid
    ? t`Add at least one model.`
    : errorCode === "MODEL_NOT_FOUND"
      ? t`A model is no longer offered by its connection. Choose another model.`
      : errorCode === "UNSUPPORTED_THINKING_LEVEL"
        ? t`A model does not support its thinking level. Choose another level.`
        : undefined;
  const otherError =
    errorCode === "POOL_NOT_FOUND"
      ? t`This pool was deleted. Close the dialog to see the current pools.`
      : save.isError && nameError === undefined && entriesError === undefined
        ? t`The pool could not be saved. Try again.`
        : undefined;

  const change = (next: DraftEntry[]) => {
    setEntries(next);
    setEntriesInvalid(false);
    save.reset();
  };

  const firstEntry = (): PoolEntry | undefined => {
    const connection = usable[0];
    const model = connection?.models[0];
    if (connection === undefined || model === undefined) return undefined;
    return {
      target: { kind: "connection", connectionId: connection.id },
      modelId: model.id,
      thinkingLevel: model.thinkingLevels[0] ?? "off",
    };
  };

  const submit = () => {
    const trimmed = name.trim();
    const badName = trimmed.length === 0 || trimmed.length > maxName;
    const badEntries = entries.length === 0;
    setNameInvalid(badName);
    setEntriesInvalid(badEntries);
    if (badName) {
      nameRef.current?.focus();
      return;
    }
    if (badEntries) {
      addRef.current?.focus();
      return;
    }
    const input = {
      name: trimmed,
      entries: entries.map(({ key: _key, ...entry }) => entry),
    };
    if (pool === undefined) create.mutate(input);
    else update.mutate({ id: pool.id, ...input });
  };

  const poolName = pool?.name ?? "";
  const first = firstEntry();

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {pool === undefined ? t`New pool` : t`Edit ${poolName}`}
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Each agent picks one model and connection from the pool at random
              and keeps it.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id="pool-form"
            className="space-y-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <Field data-invalid={nameError !== undefined}>
              <FieldLabel htmlFor={ids.name}>
                <Trans>Name</Trans>
              </FieldLabel>
              <Input
                ref={nameRef}
                id={ids.name}
                value={name}
                autoComplete="off"
                aria-invalid={nameError !== undefined}
                aria-describedby={
                  nameError === undefined ? undefined : ids.nameError
                }
                onChange={(event) => {
                  setName(event.target.value);
                  setNameInvalid(false);
                  save.reset();
                }}
              />
              {nameError === undefined ? null : (
                <FieldError id={ids.nameError}>{nameError}</FieldError>
              )}
            </Field>
            <fieldset
              className="space-y-1"
              aria-describedby={
                entriesError === undefined ? undefined : ids.entriesError
              }
            >
              <legend className="text-sm font-medium">
                <Trans>Models</Trans>
              </legend>
              {usable.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <Trans>
                    No connection has a model yet. Add a connection under Model
                    providers first.
                  </Trans>
                </p>
              ) : (
                <ul className="divide-y">
                  {entries.map((entry, index) => (
                    <EntryRow
                      key={entry.key}
                      index={index}
                      entry={entry}
                      connections={usable}
                      onChange={(next) => {
                        change(
                          entries.map((item) =>
                            item.key === entry.key
                              ? { ...next, key: item.key }
                              : item,
                          ),
                        );
                      }}
                      onRemove={() => {
                        change(
                          entries.filter((item) => item.key !== entry.key),
                        );
                      }}
                    />
                  ))}
                </ul>
              )}
              {entriesError === undefined ? null : (
                <p
                  id={ids.entriesError}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {entriesError}
                </p>
              )}
              {first === undefined ||
              entries.length >= POOL_ENTRIES_MAX ? null : (
                <Button
                  ref={addRef}
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    change([...entries, keyed(first)]);
                  }}
                >
                  <PlusIcon aria-hidden />
                  <Trans>Add model</Trans>
                </Button>
              )}
            </fieldset>
          </form>
          {otherError === undefined ? null : (
            <p role="alert" className="text-sm text-destructive">
              {otherError}
            </p>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button type="submit" form="pool-form" isPending={save.isPending}>
            <Trans>Save pool</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EntryRow({
  index,
  entry,
  connections,
  onChange,
  onRemove,
}: {
  index: number;
  entry: PoolEntry;
  connections: readonly ModelConnectionDto[];
  onChange: (entry: PoolEntry) => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const { targetName, thinkingLevelName } = usePoolEntryLabels(connections);
  const position = index + 1;
  const connectionId = useId();
  const modelId = useId();
  const levelId = useId();
  const models = modelsOf(connections, entry.target);
  const model = models.find((item) => item.id === entry.modelId);
  const targetOptions = [
    ...suppliers(connections).map((supplier: ModelSupplier) => {
      const brand = MODEL_SUPPLIERS[supplier].brand;
      return {
        value: `supplier:${supplier}`,
        label: t`Any ${brand} connection`,
      };
    }),
    ...connections.map((item) => ({
      value: `connection:${item.id}`,
      label: item.name,
    })),
  ];
  const current = targetValue(entry.target);
  if (!targetOptions.some((option) => option.value === current)) {
    targetOptions.push({ value: current, label: targetName(entry.target) });
  }
  const modelOptions = models.map((item) => ({
    value: item.id,
    label: item.name,
  }));
  if (model === undefined) {
    modelOptions.push({ value: entry.modelId, label: entry.modelId });
  }
  const levels = model?.thinkingLevels ?? [entry.thinkingLevel];
  const levelOptions = (
    levels.includes(entry.thinkingLevel)
      ? levels
      : [entry.thinkingLevel, ...levels]
  ).map((level) => ({ value: level, label: thinkingLevelName(level) }));

  return (
    <li className="relative py-4 pe-10">
      <fieldset className="min-w-0">
        <legend className="mb-3 text-sm font-medium">
          <Trans>Model {position}</Trans>
        </legend>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor={connectionId}>
              <Trans>Connection</Trans>
            </FieldLabel>
            <SearchableSelect
              id={connectionId}
              label={t`Connection of model ${position}`}
              value={current}
              options={targetOptions}
              onValueChange={(value) => {
                if (value === null) return;
                const target = parseTarget(value);
                if (target === undefined) return;
                const nextModels = modelsOf(connections, target);
                const kept = nextModels.find(
                  (item) => item.id === entry.modelId,
                );
                const nextModel = kept ?? nextModels[0];
                if (nextModel === undefined) return;
                onChange({
                  target,
                  modelId: nextModel.id,
                  thinkingLevel: nextModel.thinkingLevels.includes(
                    entry.thinkingLevel,
                  )
                    ? entry.thinkingLevel
                    : (nextModel.thinkingLevels[0] ?? "off"),
                });
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={modelId}>
              <Trans>Model</Trans>
            </FieldLabel>
            <SearchableSelect
              id={modelId}
              label={t`Model ${position}`}
              value={entry.modelId}
              options={modelOptions}
              onValueChange={(value) => {
                const nextModel = models.find((item) => item.id === value);
                if (nextModel === undefined) return;
                onChange({
                  ...entry,
                  modelId: nextModel.id,
                  thinkingLevel: nextModel.thinkingLevels.includes(
                    entry.thinkingLevel,
                  )
                    ? entry.thinkingLevel
                    : (nextModel.thinkingLevels[0] ?? "off"),
                });
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={levelId}>
              <Trans>Thinking level</Trans>
            </FieldLabel>
            <OptionSelect
              id={levelId}
              aria-label={t`Thinking level of model ${position}`}
              value={entry.thinkingLevel}
              options={levelOptions}
              onValueChange={(value) => {
                onChange({ ...entry, thinkingLevel: value });
              }}
            />
          </Field>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute end-0 top-3"
          aria-label={t`Remove model ${position}`}
          onClick={onRemove}
        >
          <XIcon aria-hidden />
        </Button>
      </fieldset>
    </li>
  );
}
