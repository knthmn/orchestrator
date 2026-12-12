import { zodResolver } from "@hookform/resolvers/zod";
import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm, useFormState } from "react-hook-form";
import * as z from "zod";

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
import { InputFormField } from "@/components/ui/form-fields";
import {
  CONNECTION_NAME_MAX_LENGTH,
  type ModelConnectionDto,
  ModelConnectionName,
  ModelConnectionCapacityWeight,
  ProviderKey,
  type ProviderKeyConnectionKind,
} from "@/definitions/modelConnection.defn";
import { orpc } from "@/lib/orpc";

import { kindLabel } from "./connectionLabels";
import { ProviderKeyDescription } from "./ProviderKeyDescription";
import { TestResult } from "./TestResult";

function keyForm(editing: boolean) {
  return z.object({
    capacityWeight: z
      .string()
      .refine(
        (value) =>
          ModelConnectionCapacityWeight.safeParse(Number(value)).success,
      ),
    name: z
      .string()
      .refine((value) => ModelConnectionName.safeParse(value).success),
    key: z
      .string()
      .refine((value) =>
        value.trim() === "" ? editing : ProviderKey.safeParse(value).success,
      ),
  });
}
type KeyFormValues = z.infer<ReturnType<typeof keyForm>>;

export function ProviderKeyDialog({
  kind,
  connection,
  onClose,
}: {
  kind: ProviderKeyConnectionKind;
  connection: ModelConnectionDto | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const label = kindLabel(i18n, kind);
  const editing = connection !== undefined;
  const keyStored = connection?.status === "keyStored";

  const form = useForm<KeyFormValues>({
    resolver: zodResolver(keyForm(editing), {
      error: (issue) => {
        if (issue.path?.[0] === "capacityWeight")
          return t`Enter a positive, finite capacity weight.`;
        const max = CONNECTION_NAME_MAX_LENGTH;
        if (issue.path?.[0] === "name") {
          return t`Enter a name of 1 to ${max} characters.`;
        }
        return issue.input === undefined ||
          (typeof issue.input === "string" && issue.input.trim() === "")
          ? t`Enter the API key.`
          : t`Enter a shorter API key.`;
      },
    }),
    defaultValues: {
      name: connection?.name ?? "",
      key: "",
      capacityWeight: String(connection?.capacityWeight ?? 1),
    },
  });
  const { isDirty } = useFormState({ control: form.control });

  const save = useMutation(
    orpc.modelConnections.saveProviderKey.mutationOptions({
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
              ? t`The server has the most ${label} connections it allows. Remove one first.`
              : isDefinedError(error) && error.code === "CONNECTION_NOT_FOUND"
                ? t`The connection no longer exists.`
                : t`The connection could not be saved. Try again.`,
        });
      },
    }),
  );
  const test = useMutation(orpc.modelConnections.test.mutationOptions());

  const close = () => {
    if (
      isDirty &&
      !window.confirm(t`Discard your changes to this connection?`)
    ) {
      return;
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {editing ? label : <Trans>Connect {label}</Trans>}
          </DialogTitle>
          <DialogDescription>
            <ProviderKeyDescription kind={kind} />
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form
            id="provider-key-form"
            className="space-y-6"
            noValidate
            onSubmit={(event) => {
              void form.handleSubmit((values) => {
                if (save.isPending) return;
                const key = values.key.trim();
                save.mutate({
                  ...(connection === undefined ? {} : { id: connection.id }),
                  kind,
                  name: values.name.trim(),
                  capacityWeight: Number(values.capacityWeight),
                  ...(key === "" ? {} : { key }),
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
            <InputFormField
              control={form.control}
              name="capacityWeight"
              label={t`Capacity weight`}
              type="number"
              inputMode="decimal"
              description={t`Relative capacity. A weight of 5 handles about five times the active-agent load of a weight of 1.`}
            />
            <InputFormField
              control={form.control}
              name="key"
              label={t`API key`}
              type="password"
              autoComplete="new-password"
              description={
                keyStored
                  ? t`A key is stored. Leave this empty to keep it.`
                  : connection?.status === "credentialUnreadable"
                    ? t`The stored key can no longer be read. Enter the key again.`
                    : undefined
              }
            />
            {form.formState.errors.root?.message === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {form.formState.errors.root.message}
              </p>
            )}
            {connection === undefined ? null : (
              <div className="space-y-3 border-t pt-4">
                <Button
                  type="button"
                  variant="ghost"
                  isPending={test.isPending}
                  onClick={() => {
                    test.mutate({ id: connection.id });
                  }}
                >
                  <Trans>Test connection</Trans>
                </Button>
                <TestResult result={test.data} />
              </div>
            )}
          </form>
        </DialogBody>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="provider-key-form"
            isPending={save.isPending}
          >
            <Trans>Save connection</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
