import { zodResolver } from "@hookform/resolvers/zod";
import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useRef } from "react";
import {
  type Control,
  Controller,
  useFieldArray,
  useForm,
  useFormState,
  useWatch,
} from "react-hook-form";
import * as z from "zod";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogClose,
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
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { InputFormField } from "@/components/ui/form-fields";
import { Input } from "@/components/ui/input";
import {
  CONNECTION_NAME_MAX_LENGTH,
  ENDPOINT_CONTEXT_WINDOW_MAX,
  ENDPOINT_CONTEXT_WINDOW_MIN,
  ENDPOINT_DEFAULT_CONTEXT_WINDOW,
  ENDPOINT_DEFAULT_MAX_TOKENS,
  ENDPOINT_KEYLESS_API_KEY,
  ENDPOINT_MODELS_MAX,
  EndpointBaseUrl,
  type EndpointModel,
  type EndpointModelListDto,
  EndpointKey,
  type ModelConnectionDto,
  ModelConnectionName,
  ModelConnectionCapacityWeight,
} from "@/definitions/modelConnection.defn";
import { orpc } from "@/lib/orpc";

import { TestResult } from "./TestResult";

const tokens = (value: string) =>
  Number(value.trim().replaceAll(/[\s,._]/g, ""));
const tokenCount = (min: number, max: number) =>
  z.string().refine((value) => {
    const count = tokens(value);
    return Number.isInteger(count) && count >= min && count <= max;
  });

const ModelRow = z.object({
  id: z.string().refine((value) => value.trim() !== ""),
  name: z.string(),
  contextWindow: tokenCount(
    ENDPOINT_CONTEXT_WINDOW_MIN,
    ENDPOINT_CONTEXT_WINDOW_MAX,
  ),
  maxTokens: tokenCount(1, ENDPOINT_CONTEXT_WINDOW_MAX),
  images: z.boolean(),
  reasoning: z.boolean(),
});

const EndpointForm = z.object({
  capacityWeight: z
    .string()
    .refine(
      (value) => ModelConnectionCapacityWeight.safeParse(Number(value)).success,
    ),
  name: z
    .string()
    .refine((value) => ModelConnectionName.safeParse(value).success),
  baseUrl: z
    .string()
    .refine((value) => EndpointBaseUrl.safeParse(value).success),
  key: z
    .string()
    .refine(
      (value) => value.trim() === "" || EndpointKey.safeParse(value).success,
    ),
  clearKey: z.boolean(),
  models: z
    .array(ModelRow)
    .min(1)
    .max(ENDPOINT_MODELS_MAX)
    .superRefine((models, context) => {
      const seen = new Set<string>();
      models.forEach((model, index) => {
        const id = model.id.trim();
        if (seen.has(id)) {
          context.addIssue({
            code: "custom",
            path: [index, "id"],
            params: { problem: "duplicate" },
          });
        }
        seen.add(id);
        if (tokens(model.maxTokens) > tokens(model.contextWindow)) {
          context.addIssue({
            code: "custom",
            path: [index, "maxTokens"],
            params: { problem: "tooLarge" },
          });
        }
      });
    }),
});
type EndpointFormValues = z.infer<typeof EndpointForm>;

function toRow(model: EndpointModel): EndpointFormValues["models"][number] {
  return {
    ...model,
    contextWindow: String(model.contextWindow),
    maxTokens: String(model.maxTokens),
  };
}

function newRow(id: string): EndpointFormValues["models"][number] {
  return {
    id,
    name: "",
    contextWindow: String(ENDPOINT_DEFAULT_CONTEXT_WINDOW),
    maxTokens: String(ENDPOINT_DEFAULT_MAX_TOKENS),
    images: false,
    reasoning: false,
  };
}

function toModels(values: EndpointFormValues): EndpointModel[] {
  return values.models.map((model) => {
    const id = model.id.trim();
    const name = model.name.trim();
    return {
      id,
      name: name === "" ? id : name,
      contextWindow: tokens(model.contextWindow),
      maxTokens: tokens(model.maxTokens),
      images: model.images,
      reasoning: model.reasoning,
    };
  });
}

export function EndpointDialog({
  connection,
  onClose,
}: {
  connection: ModelConnectionDto | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const keyStored = connection?.status === "keyStored";
  const keyUnreadable = connection?.status === "credentialUnreadable";
  const placeholderKey = ENDPOINT_KEYLESS_API_KEY;
  const addModelRef = useRef<HTMLButtonElement>(null);

  const capacityId = useId();
  const capacityHintId = useId();
  const capacityErrorId = useId();

  const form = useForm<EndpointFormValues>({
    resolver: zodResolver(EndpointForm, {
      error: (issue) => {
        const [field, index, column] = issue.path ?? [];
        const problem =
          issue.code === "custom"
            ? (issue.params as { problem?: string } | undefined)?.problem
            : undefined;
        const max = CONNECTION_NAME_MAX_LENGTH;
        if (field === "capacityWeight") {
          return t`Enter a capacity weight greater than 0.`;
        }
        if (field === "name") {
          return t`Enter a name of 1 to ${max} characters.`;
        }
        if (field === "baseUrl") {
          return t`Enter a base URL that starts with http:// or https://, without a query or a user name.`;
        }
        if (field === "key") return t`Enter a shorter API key.`;
        if (field === "models" && index === undefined) {
          return t`Add at least one model.`;
        }
        if (column === "id") {
          return problem === "duplicate"
            ? t`Each model ID can appear once.`
            : t`Enter the model ID.`;
        }
        if (column === "contextWindow") {
          const min = ENDPOINT_CONTEXT_WINDOW_MIN;
          const most = ENDPOINT_CONTEXT_WINDOW_MAX;
          return t`Enter a context window from ${min} to ${most} tokens.`;
        }
        if (column === "maxTokens") {
          return problem === "tooLarge"
            ? t`Enter a maximum output no larger than the context window.`
            : t`Enter a maximum output of at least 1 token.`;
        }
        return undefined;
      },
    }),
    defaultValues: {
      name: connection?.name ?? "",
      capacityWeight: String(connection?.capacityWeight ?? 1),
      baseUrl: connection?.endpoint?.baseUrl ?? "",
      key: "",
      clearKey: false,
      models: (connection?.endpoint?.models ?? []).map(toRow),
    },
  });
  const models = useFieldArray({ control: form.control, name: "models" });
  const { isDirty } = useFormState({ control: form.control });

  const save = useMutation(
    orpc.modelConnections.saveEndpoint.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
        void queryClient.invalidateQueries({
          queryKey: orpc.modelPools.list.queryKey(),
        });
        onClose();
      },
      onError: (error) => {
        if (isDefinedError(error) && error.code === "DUPLICATE_NAME") {
          form.setError(
            "name",
            {
              message: t`Another connection has this name. Choose another name.`,
            },
            { shouldFocus: true },
          );
          return;
        }
        form.setError("root", {
          message:
            isDefinedError(error) && error.code === "TOO_MANY_CONNECTIONS"
              ? t`The server has the most endpoints it allows. Remove one first.`
              : t`The endpoint could not be saved. Try again.`,
        });
      },
    }),
  );
  const test = useMutation(
    orpc.modelConnections.testEndpoint.mutationOptions(),
  );
  const load = useMutation(
    orpc.modelConnections.listEndpointModels.mutationOptions(),
  );

  const draft = (values: EndpointFormValues) => ({
    ...(connection === undefined ? {} : { id: connection.id }),
    baseUrl: values.baseUrl.trim(),
    models: toModels(values),
    ...(values.key.trim() === "" ? {} : { key: values.key.trim() }),
    ...(values.clearKey ? { clearKey: true } : {}),
  });

  const loadModels = async () => {
    const valid = await form.trigger(["baseUrl", "key"], { shouldFocus: true });
    if (!valid) return;
    const { baseUrl, key, clearKey } = form.getValues();
    load.mutate({
      ...(connection === undefined ? {} : { id: connection.id }),
      baseUrl: baseUrl.trim(),
      ...(key.trim() === "" ? {} : { key: key.trim() }),
      ...(clearKey ? { clearKey: true } : {}),
    });
  };

  const watchedModels = useWatch({ control: form.control, name: "models" });
  const listedIds = new Set(watchedModels.map((model) => model.id.trim()));

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (
          isDirty &&
          !window.confirm(t`Discard your changes to this endpoint?`)
        ) {
          return;
        }
        onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {connection === undefined ? (
              <Trans>Connect an OpenAI-compatible endpoint</Trans>
            ) : (
              <Trans>OpenAI-compatible endpoint</Trans>
            )}
          </DialogTitle>
          <DialogDescription>
            <Trans>
              A server with the OpenAI chat completions API, such as Ollama,
              vLLM, LM Studio or LiteLLM.
            </Trans>
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id="endpoint-form"
            className="space-y-6"
            noValidate
            onSubmit={(event) => {
              void form.handleSubmit((values) => {
                save.mutate({
                  name: values.name.trim(),
                  capacityWeight: Number(values.capacityWeight),
                  ...draft(values),
                });
              })(event);
            }}
          >
            <InputFormField
              control={form.control}
              name="name"
              label={t`Name`}
              autoComplete="off"
            />
            <Controller
              control={form.control}
              name="capacityWeight"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor={capacityId}>
                    <Trans>Capacity weight</Trans>
                  </FieldLabel>
                  <Input
                    {...field}
                    id={capacityId}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    aria-invalid={fieldState.invalid}
                    aria-describedby={[
                      capacityHintId,
                      fieldState.invalid ? capacityErrorId : null,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  />
                  <FieldDescription id={capacityHintId}>
                    <Trans>
                      Relative capacity for model selection, not a quota or hard
                      cap.
                    </Trans>
                  </FieldDescription>
                  {fieldState.invalid ? (
                    <FieldError
                      id={capacityErrorId}
                      errors={[fieldState.error]}
                    />
                  ) : null}
                </Field>
              )}
            />
            <InputFormField
              control={form.control}
              name="baseUrl"
              label={t`Base URL`}
              type="url"
              autoComplete="off"
              placeholder="http://192.168.1.10:11434/v1"
              description={t`The address that /chat/completions and /models are relative to, usually ending in /v1.`}
            />
            <InputFormField
              control={form.control}
              name="key"
              label={t`API key (optional)`}
              type="password"
              autoComplete="new-password"
              description={
                keyStored
                  ? t`A key is stored. Leave this empty to keep it. The key goes only to the origin of the saved base URL; saving another origin removes it unless you enter it again.`
                  : keyUnreadable
                    ? t`The stored key can no longer be read. Enter the key again.`
                    : t`Without a key, the server sends the placeholder key "${placeholderKey}".`
              }
            />
            {keyStored ? (
              <Controller
                control={form.control}
                name="clearKey"
                render={({ field }) => (
                  <Field orientation="horizontal">
                    <Checkbox
                      id="endpoint-clear-key"
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                    <FieldLabel htmlFor="endpoint-clear-key">
                      <Trans>Remove the stored key</Trans>
                    </FieldLabel>
                  </Field>
                )}
              />
            ) : null}

            <FieldSet>
              <FieldLegend>
                <Trans>Models</Trans>
              </FieldLegend>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  isPending={load.isPending}
                  onClick={() => {
                    void loadModels();
                  }}
                >
                  <Trans>Load models</Trans>
                </Button>
                <Button
                  ref={addModelRef}
                  type="button"
                  variant="outline"
                  onClick={() => {
                    models.append(newRow(""));
                  }}
                >
                  <PlusIcon aria-hidden />
                  <Trans>Add model</Trans>
                </Button>
              </div>
              <LoadedModels
                result={load.data}
                listed={listedIds}
                onAdd={(id) => {
                  models.append(newRow(id));
                }}
              />
              {models.fields.map((field, index) => (
                <ModelFields
                  key={field.id}
                  control={form.control}
                  index={index}
                  onRemove={() => {
                    models.remove(index);
                    addModelRef.current?.focus();
                  }}
                />
              ))}
              {(form.formState.errors.models?.root?.message ??
              form.formState.errors.models?.message) ? (
                <FieldError>
                  {form.formState.errors.models.root?.message ??
                    form.formState.errors.models.message}
                </FieldError>
              ) : null}
            </FieldSet>

            {form.formState.errors.root?.message === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {form.formState.errors.root.message}
              </p>
            )}
            <TestResult result={test.data} />
          </form>
        </DialogBody>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>
            <Trans>Cancel</Trans>
          </DialogClose>
          <Button
            type="button"
            variant="outline"
            isPending={test.isPending}
            onClick={() => {
              void form.handleSubmit((values) => {
                test.mutate(draft(values));
              })();
            }}
          >
            <Trans>Test endpoint</Trans>
          </Button>
          <Button type="submit" form="endpoint-form" isPending={save.isPending}>
            <Trans>Save endpoint</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LoadedModels({
  result,
  listed,
  onAdd,
}: {
  result: EndpointModelListDto | undefined;
  listed: ReadonlySet<string>;
  onAdd: (id: string) => void;
}) {
  if (result === undefined) return null;
  if (!result.ok) {
    const detail = result.detail;
    return (
      <div role="status" className="space-y-1 text-sm text-destructive">
        <p>
          {result.reason === "httpStatus" ? (
            <Trans>The endpoint answered with HTTP {detail}.</Trans>
          ) : result.reason === "timeout" ? (
            <Trans>The endpoint did not answer in time.</Trans>
          ) : result.reason === "unreachable" ? (
            <Trans>The endpoint could not be reached.</Trans>
          ) : result.reason === "tooLarge" ? (
            <Trans>The model list is too large.</Trans>
          ) : (
            <Trans>The endpoint did not return a model list.</Trans>
          )}
        </p>
        {result.reason === "unreachable" && detail !== null ? (
          <p className="break-words text-muted-foreground">{detail}</p>
        ) : null}
      </div>
    );
  }
  const available = result.ids.filter((id) => !listed.has(id));
  return (
    <div role="status" className="space-y-2">
      <p className="text-sm text-muted-foreground">
        {available.length === 0 ? (
          <Trans>All models of the endpoint are in the list.</Trans>
        ) : (
          <Trans>Choose a model to add it.</Trans>
        )}
      </p>
      <ul className="flex flex-wrap gap-2">
        {available.map((id) => (
          <li key={id}>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="max-w-full"
              onClick={() => {
                onAdd(id);
              }}
            >
              <PlusIcon aria-hidden />
              <span className="truncate">{id}</span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ModelFields({
  control,
  index,
  onRemove,
}: {
  control: Control<EndpointFormValues>;
  index: number;
  onRemove: () => void;
}) {
  const { t } = useLingui();
  const imagesId = useId();
  const reasoningId = useId();
  const position = index + 1;

  return (
    <fieldset className="relative space-y-4 rounded-lg border p-4">
      <legend className="float-left text-sm font-medium">
        <Trans>Model {position}</Trans>
      </legend>
      <Button
        type="button"
        size="icon-sm"
        variant="ghost"
        className="absolute end-2 top-2"
        aria-label={t`Remove model ${position}`}
        onClick={onRemove}
      >
        <Trash2Icon aria-hidden />
      </Button>
      <div className="clear-both" />
      <div className="grid gap-4 sm:grid-cols-2">
        <InputFormField
          control={control}
          name={`models.${index}.id`}
          label={t`Model ID`}
          autoComplete="off"
        />
        <InputFormField
          control={control}
          name={`models.${index}.name`}
          label={t`Display name (optional)`}
          autoComplete="off"
        />
        <InputFormField
          control={control}
          name={`models.${index}.contextWindow`}
          label={t`Context window (tokens)`}
          inputMode="numeric"
          autoComplete="off"
        />
        <InputFormField
          control={control}
          name={`models.${index}.maxTokens`}
          label={t`Maximum output (tokens)`}
          inputMode="numeric"
          autoComplete="off"
        />
      </div>
      <div className="flex flex-wrap gap-6">
        <Controller
          control={control}
          name={`models.${index}.images`}
          render={({ field }) => (
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id={imagesId}
                checked={field.value}
                onCheckedChange={field.onChange}
              />
              <FieldLabel htmlFor={imagesId}>
                <Trans>Accepts images</Trans>
              </FieldLabel>
            </Field>
          )}
        />
        <Controller
          control={control}
          name={`models.${index}.reasoning`}
          render={({ field }) => (
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id={reasoningId}
                checked={field.value}
                onCheckedChange={field.onChange}
              />
              <FieldLabel htmlFor={reasoningId}>
                <Trans>Supports thinking</Trans>
              </FieldLabel>
            </Field>
          )}
        />
      </div>
      <FieldDescription>
        <Trans>
          Enter the context window that the server really uses. Ollama uses a
          small one unless you set num_ctx.
        </Trans>
      </FieldDescription>
    </fieldset>
  );
}
