import { Trans, useLingui } from "@lingui/react/macro";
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
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/native-select";
import type {
  ModelConnectionDto,
  ModelDto,
  ThinkingLevel,
} from "@/definitions/modelConnection.defn";
import type { ModelTierDto, TierModel } from "@/definitions/modelTier.defn";
import { useTierLabels } from "@/hooks/useTierLabels";
import { orpc } from "@/lib/orpc";

type FieldName = "model" | "thinkingLevel";

function firstLevel(model: ModelDto | undefined): ThinkingLevel {
  return model?.thinkingLevels[0] ?? "off";
}

function currentSelection(
  connections: readonly ModelConnectionDto[],
  current: TierModel | null,
): TierModel | undefined {
  const connection = connections.find(
    (item) => item.id === current?.connectionId,
  );
  const model = connection?.models.find((item) => item.id === current?.modelId);
  if (current === null || connection === undefined || model === undefined) {
    return undefined;
  }
  return {
    connectionId: connection.id,
    modelId: model.id,
    thinkingLevel: model.thinkingLevels.includes(current.thinkingLevel)
      ? current.thinkingLevel
      : firstLevel(model),
  };
}

function firstSelection(
  connections: readonly ModelConnectionDto[],
): TierModel | undefined {
  const first = connections[0];
  const firstModel = first?.models[0];
  if (first === undefined || firstModel === undefined) return undefined;
  return {
    connectionId: first.id,
    modelId: firstModel.id,
    thinkingLevel: firstLevel(firstModel),
  };
}

export function TierDialog({
  tier,
  connections,
  onClose,
}: {
  tier: ModelTierDto;
  connections: readonly ModelConnectionDto[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const { tierName, thinkingLevelName } = useTierLabels();
  const queryClient = useQueryClient();
  const usable = connections.filter((item) => item.models.length > 0);
  const current = currentSelection(usable, tier.model);
  const [chosen, setChosen] = useState(() => current ?? firstSelection(usable));
  const selection =
    currentSelection(usable, chosen ?? null) ??
    current ??
    firstSelection(usable);
  const [fieldError, setFieldError] = useState<
    { field: FieldName; message: string } | undefined
  >();
  const name = tierName(tier.tier);
  const unavailableId =
    tier.model !== null && current === undefined
      ? tier.model.modelId
      : undefined;
  const connectionFieldId = useId();
  const modelFieldId = useId();
  const levelFieldId = useId();
  const modelErrorId = useId();
  const levelErrorId = useId();
  const modelRef = useRef<HTMLSelectElement>(null);
  const levelRef = useRef<HTMLSelectElement>(null);

  const set = useMutation(orpc.modelTiers.set.mutationOptions());

  function save(model: TierModel | null) {
    setFieldError(undefined);
    set.mutate(
      { tier: tier.tier, model },
      {
        onSuccess: (data) => {
          queryClient.setQueryData(orpc.modelTiers.list.queryKey(), data);
          onClose();
        },
        onError: (error) => {
          if (isDefinedError(error) && error.code === "MODEL_NOT_FOUND") {
            setFieldError({
              field: "model",
              message: t`The model is no longer available. Choose another model.`,
            });
            modelRef.current?.focus();
            void queryClient.invalidateQueries({
              queryKey: orpc.modelConnections.list.queryKey(),
            });
            void queryClient.invalidateQueries({
              queryKey: orpc.modelTiers.list.queryKey(),
            });
          } else if (
            isDefinedError(error) &&
            error.code === "UNSUPPORTED_THINKING_LEVEL"
          ) {
            setFieldError({
              field: "thinkingLevel",
              message: t`The model does not support this thinking level. Choose another level.`,
            });
            levelRef.current?.focus();
            void queryClient.invalidateQueries({
              queryKey: orpc.modelConnections.list.queryKey(),
            });
          }
        },
      },
    );
  }

  function choose(next: TierModel) {
    setChosen(next);
    setFieldError(undefined);
    set.reset();
  }

  const connection = usable.find((item) => item.id === selection?.connectionId);
  const model = connection?.models.find(
    (item) => item.id === selection?.modelId,
  );
  const modelError =
    fieldError?.field === "model" ? fieldError.message : undefined;
  const levelError =
    fieldError?.field === "thinkingLevel" ? fieldError.message : undefined;
  const formError =
    set.isError && fieldError === undefined
      ? t`The tier could not be saved. Try again.`
      : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !set.isPending) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t`${name} tier`}</DialogTitle>
          <DialogDescription>
            <Trans>
              Agents that ask for this tier use the model you choose here, from
              their next request.
            </Trans>
          </DialogDescription>
        </DialogHeader>

        {unavailableId === undefined ? null : (
          <p className="text-sm">
            <Trans>
              The current model {unavailableId} is not available. Choose another
              model.
            </Trans>
          </p>
        )}

        {selection === undefined ? (
          <p className="text-sm text-muted-foreground">
            <Trans>
              No connection has a model yet. Add a connection under Model
              providers first.
            </Trans>
          </p>
        ) : (
          <form
            id="tier-form"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              save(selection);
            }}
          >
            <Field>
              <FieldLabel htmlFor={connectionFieldId}>
                <Trans>Connection</Trans>
              </FieldLabel>
              <NativeSelect
                id={connectionFieldId}
                value={selection.connectionId}
                onChange={(event) => {
                  const next = usable.find(
                    (item) => item.id === event.target.value,
                  );
                  const nextModel = next?.models[0];
                  if (next === undefined || nextModel === undefined) return;
                  choose({
                    connectionId: next.id,
                    modelId: nextModel.id,
                    thinkingLevel: firstLevel(nextModel),
                  });
                }}
              >
                {usable.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field data-invalid={modelError !== undefined}>
              <FieldLabel htmlFor={modelFieldId}>
                <Trans>Model</Trans>
              </FieldLabel>
              <NativeSelect
                ref={modelRef}
                id={modelFieldId}
                value={selection.modelId}
                aria-invalid={modelError !== undefined}
                aria-describedby={
                  modelError === undefined ? undefined : modelErrorId
                }
                onChange={(event) => {
                  const nextModel = connection?.models.find(
                    (item) => item.id === event.target.value,
                  );
                  if (nextModel === undefined) return;
                  choose({
                    ...selection,
                    modelId: nextModel.id,
                    thinkingLevel: nextModel.thinkingLevels.includes(
                      selection.thinkingLevel,
                    )
                      ? selection.thinkingLevel
                      : firstLevel(nextModel),
                  });
                }}
              >
                {connection?.models.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
              {modelError === undefined ? null : (
                <FieldError id={modelErrorId}>{modelError}</FieldError>
              )}
            </Field>
            <Field data-invalid={levelError !== undefined}>
              <FieldLabel htmlFor={levelFieldId}>
                <Trans>Thinking level</Trans>
              </FieldLabel>
              <NativeSelect
                ref={levelRef}
                id={levelFieldId}
                value={selection.thinkingLevel}
                aria-invalid={levelError !== undefined}
                aria-describedby={
                  levelError === undefined ? undefined : levelErrorId
                }
                onChange={(event) => {
                  const level = model?.thinkingLevels.find(
                    (item) => item === event.target.value,
                  );
                  if (level === undefined) return;
                  choose({ ...selection, thinkingLevel: level });
                }}
              >
                {model?.thinkingLevels.map((level) => (
                  <option key={level} value={level}>
                    {thinkingLevelName(level)}
                  </option>
                ))}
              </NativeSelect>
              {levelError === undefined ? null : (
                <FieldError id={levelErrorId}>{levelError}</FieldError>
              )}
            </Field>
          </form>
        )}

        {formError === undefined ? null : (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}

        <DialogFooter>
          {tier.tier !== "medium" && tier.model !== null ? (
            <Button
              variant="outline"
              className="sm:me-auto"
              isPending={set.isPending && set.variables.model === null}
              disabled={set.isPending && set.variables.model !== null}
              onClick={() => {
                save(null);
              }}
            >
              <Trans>Clear tier</Trans>
            </Button>
          ) : null}
          <Button variant="outline" disabled={set.isPending} onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          {selection === undefined ? null : (
            <Button
              type="submit"
              form="tier-form"
              isPending={set.isPending && set.variables.model !== null}
              disabled={set.isPending && set.variables.model === null}
            >
              <Trans>Save tier</Trans>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
