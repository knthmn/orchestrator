import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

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
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  MODEL_CONNECTION_KINDS,
  type ModelConnectionDto,
  type ModelDto,
  type ThinkingLevel,
} from "@/definitions/modelConnection.defn";
import {
  type ModelPoolDto,
  POOL_ENTRIES_MAX,
  POOL_NAME_MAX_LENGTH,
  type PoolEntry,
  type PoolEntryTarget,
} from "@/definitions/modelPool.defn";
import { useThinkingLevelName } from "@/hooks/useThinkingLevelName";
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

type TargetCatalog = { target: PoolEntryTarget; models: ModelDto[] };

function selectableModels(
  connections: readonly ModelConnectionDto[],
  target: PoolEntryTarget,
): ModelDto[] {
  const byId = new Map<string, ModelDto>();
  const excluded = new Map<string, Set<ThinkingLevel>>();
  for (const connection of targetConnections(connections, target)) {
    const retained = new Set(connection.catalog?.retained);
    const incomplete = new Set(connection.catalog?.incomplete);
    for (const model of connection.models) {
      if (retained.has(model.id)) {
        const levels = excluded.get(model.id) ?? new Set<ThinkingLevel>();
        for (const level of model.thinkingLevels) levels.add(level);
        excluded.set(model.id, levels);
        continue;
      }
      if (incomplete.has(model.id)) continue;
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
  return [...byId.values()]
    .map((model) => ({
      ...model,
      thinkingLevels: model.thinkingLevels.filter(
        (level) => !excluded.get(model.id)?.has(level),
      ),
    }))
    .filter((model) => model.thinkingLevels.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function selectableCatalogs(
  connections: readonly ModelConnectionDto[],
): TargetCatalog[] {
  const suppliers = new Set(
    connections.map((item) => MODEL_CONNECTION_KINDS[item.kind].supplier),
  );
  const targets: PoolEntryTarget[] = [
    ...[...suppliers].map((supplier) => ({
      kind: "supplier" as const,
      supplier,
    })),
    ...connections.map((item) => ({
      kind: "connection" as const,
      connectionId: item.id,
    })),
  ];
  return targets
    .map((target) => ({
      target,
      models: selectableModels(connections, target),
    }))
    .filter((item) => item.models.length > 0);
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
  const catalogs = useMemo(
    () => selectableCatalogs(connections),
    [connections],
  );
  const { targetName, modelName } = usePoolEntryLabels(connections);
  const [name, setName] = useState(pool?.name ?? "");
  const [entries, setEntries] = useState<DraftEntry[]>(() =>
    (pool?.entries ?? []).map(keyed),
  );
  const [nameInvalid, setNameInvalid] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const entriesErrorRef = useRef<HTMLParagraphElement>(null);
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

  useEffect(() => {
    if (errorCode === "NAME_TAKEN") nameRef.current?.focus();
    if (
      errorCode === "MODEL_NOT_FOUND" ||
      errorCode === "UNSUPPORTED_THINKING_LEVEL"
    ) {
      entriesErrorRef.current?.focus();
      void queryClient.invalidateQueries({
        queryKey: orpc.modelConnections.list.queryKey(),
      });
    }
  }, [errorCode, queryClient]);

  const maxName = POOL_NAME_MAX_LENGTH;
  const nameError = nameInvalid
    ? t`Enter a name of 1 to ${maxName} characters.`
    : errorCode === "NAME_TAKEN"
      ? t`Another pool already has this name. Choose another name.`
      : undefined;
  const entriesError =
    errorCode === "MODEL_NOT_FOUND"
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
    save.reset();
  };

  const firstEntry = (): PoolEntry | undefined => {
    const connection = catalogs.find(
      (item) => item.target.kind === "connection",
    );
    const model = connection?.models[0];
    if (connection === undefined || model === undefined) return undefined;
    return {
      target: connection.target,
      modelId: model.id,
      thinkingLevel: model.thinkingLevels[0] ?? "off",
    };
  };

  const submit = () => {
    if (save.isPending) return;
    const trimmed = name.trim();
    const badName = trimmed.length === 0 || trimmed.length > maxName;
    setNameInvalid(badName);
    if (badName) {
      nameRef.current?.focus();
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
              Each agent picks one model and connection from the pool and keeps
              it.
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
              {catalogs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  <Trans>
                    No models are available for new selections. Add a connection
                    or refresh its models.
                  </Trans>
                </p>
              ) : null}
              <ul className="divide-y">
                {entries.map((entry, index) => (
                  <EntryRow
                    key={entry.key}
                    index={index}
                    entry={entry}
                    catalogs={catalogs}
                    targetName={targetName}
                    currentModelLabel={modelName(entry)}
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
                      change(entries.filter((item) => item.key !== entry.key));
                    }}
                  />
                ))}
              </ul>
              {entriesError === undefined ? null : (
                <p
                  id={ids.entriesError}
                  ref={entriesErrorRef}
                  tabIndex={-1}
                  role="alert"
                  className="text-sm text-destructive"
                >
                  {entriesError}
                </p>
              )}
              {entries.length >= POOL_ENTRIES_MAX ? (
                <p className="text-xs text-muted-foreground">
                  <Trans>Up to 10 models per pool.</Trans>
                </p>
              ) : first === undefined ? null : (
                <Button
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
  catalogs,
  targetName,
  currentModelLabel,
  onChange,
  onRemove,
}: {
  index: number;
  entry: PoolEntry;
  catalogs: readonly TargetCatalog[];
  targetName: (target: PoolEntryTarget) => string;
  currentModelLabel: string;
  onChange: (entry: PoolEntry) => void;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const thinkingLevelName = useThinkingLevelName();
  const ids = { connection: useId(), model: useId(), level: useId() };
  const position = index + 1;
  const current = targetValue(entry.target);
  const models =
    catalogs.find((item) => targetValue(item.target) === current)?.models ?? [];
  const model = models.find((item) => item.id === entry.modelId);
  const targetOptions = catalogs.map(({ target }) => ({
    value: targetValue(target),
    label: targetName(target),
  }));
  if (!targetOptions.some((option) => option.value === current)) {
    targetOptions.push({ value: current, label: targetName(entry.target) });
  }
  const modelOptions = models.map((item) => ({
    value: item.id,
    label: item.name,
  }));
  if (model === undefined) {
    modelOptions.push({ value: entry.modelId, label: currentModelLabel });
  }
  const levels = model?.thinkingLevels ?? [entry.thinkingLevel];
  const levelOptions = (
    levels.includes(entry.thinkingLevel)
      ? levels
      : [entry.thinkingLevel, ...levels]
  ).map((level) => ({ value: level, label: thinkingLevelName(level) }));

  return (
    <li className="flex items-start gap-2 py-3">
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]">
        <Field className="min-w-0 gap-1">
          <FieldLabel htmlFor={ids.connection}>
            <Trans>Connection</Trans>
          </FieldLabel>
          <SearchableSelect
            required
            searchPlaceholder={t`Search connections`}
            id={ids.connection}
            label={t`Connection of model ${position}`}
            value={current}
            options={targetOptions}
            onValueChange={(value) => {
              const selected = catalogs.find(
                (item) => targetValue(item.target) === value,
              );
              if (selected === undefined) return;
              const { target, models: nextModels } = selected;
              const kept = nextModels.find((item) => item.id === entry.modelId);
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
        <Field className="min-w-0 gap-1">
          <FieldLabel htmlFor={ids.model}>
            <Trans>Model</Trans>
          </FieldLabel>
          <SearchableSelect
            required
            searchPlaceholder={t`Search models`}
            id={ids.model}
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
        <Field className="min-w-0 gap-1">
          <FieldLabel htmlFor={ids.level}>
            <Trans>Thinking level</Trans>
          </FieldLabel>
          <SearchableSelect
            search={false}
            required
            id={ids.level}
            label={t`Thinking level of model ${position}`}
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
        className="mt-6 pointer-coarse:size-11"
        aria-label={t`Remove model ${position}`}
        onClick={onRemove}
      >
        <XIcon aria-hidden />
      </Button>
    </li>
  );
}
