import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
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
import { ScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type {
  IntegrationDto,
  IntegrationKindDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";
import { ancestorIds } from "@/lib/scopeTree";

import {
  ConfigFields,
  configInput,
  initialConfig,
  sameConfig,
  submittedRowKey,
} from "./ConfigFields";

const NO_SECRET = "__none__";

export function IntegrationDialog({
  integration,
  defaultScopeId,
  kinds,
  scopes,
  secrets,
  onSaved,
  onClose,
}: {
  integration?: IntegrationDto | undefined;
  defaultScopeId?: string | undefined;
  kinds: IntegrationKindDto[];
  scopes: ScopeDto[];
  secrets: SecretDto[];
  onSaved: (name: string) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [scopeId, setScopeId] = useState(
    integration?.scopeId ??
      defaultScopeId ??
      scopes.find((scope) => scope.parentId === null)?.id ??
      "",
  );
  const [kindName, setKindName] = useState(
    integration?.kind ?? kinds[0]?.kind ?? "",
  );
  const [credentialKey, setCredentialKey] = useState(
    integration?.credential?.key ?? "",
  );
  const [signingSecretKey, setSigningSecretKey] = useState(
    integration?.signingSecret?.key ?? "",
  );
  const ids = {
    scope: useId(),
    kind: useId(),
    credential: useId(),
    credentialHint: useId(),
    signing: useId(),
    signingHint: useId(),
    keyError: useId(),
  };
  const [noKind, setNoKind] = useState(false);
  const kind = kinds.find((item) => item.kind === kindName);
  const configFields = integration?.configFields ?? kind?.configFields ?? [];
  const [initial] = useState(() =>
    initialConfig(integration?.configFields ?? []),
  );
  const [config, setConfig] = useState(initial);
  const [expectedConfigRevision] = useState(integration?.configRevision);
  const name = kind?.name ?? kindName;
  const visibleScopes = ancestorIds(scopes, scopeId);
  const keys = [
    ...new Set(
      secrets
        .filter((secret) => visibleScopes.includes(secret.scopeId))
        .map((secret) => secret.key),
    ),
  ].sort();

  const onSuccess = async () => {
    await queryClient.invalidateQueries({ queryKey: orpc.integrations.key() });
    onSaved(name);
    onClose();
  };
  const create = useMutation(
    orpc.integrations.create.mutationOptions({ onSuccess }),
  );
  const update = useMutation(
    orpc.integrations.update.mutationOptions({
      onSuccess,
      onError: async (error) => {
        if (isDefinedError(error) && error.code === "INTEGRATION_CHANGED") {
          await queryClient.invalidateQueries({
            queryKey: orpc.integrations.list.key(),
          });
        }
      },
    }),
  );
  const save = integration === undefined ? create : update;
  const missingKey =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "SECRET_NOT_FOUND"
      ? save.error.data.key
      : undefined;
  const missingIn =
    missingKey === undefined
      ? undefined
      : missingKey === credentialKey
        ? "credential"
        : "signing";
  const keyError =
    missingKey === undefined
      ? undefined
      : t`The secret ${missingKey} does not belong to this scope or a scope above it. Choose another secret.`;
  const staleConfig =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "INTEGRATION_CHANGED";
  const configProblem =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "CONFIG_INVALID"
      ? save.error.data
      : undefined;
  const problemField = configFields.find(
    (field) => field.name === configProblem?.field,
  );
  const problemRowKey =
    configProblem?.field === undefined || configProblem.row === undefined
      ? undefined
      : submittedRowKey(config, configProblem.field, configProblem.row);
  const fieldLabel = problemField?.label ?? "";
  const entryNumber = String(
    (config[problemField?.name ?? ""] ?? []).findIndex(
      (row) => row.key === problemRowKey,
    ) + 1,
  );
  const error = noKind
    ? t`Choose a service.`
    : staleConfig
      ? t`The integration changed while you were editing. Close and reopen it to load the latest settings.`
      : configProblem !== undefined
        ? problemField === undefined
          ? configProblem.message
          : problemRowKey === undefined
            ? t`Check ${fieldLabel}.`
            : t`Check entry ${entryNumber} of ${fieldLabel}.`
        : save.isError && missingKey === undefined
          ? isDefinedError(save.error) &&
            save.error.code === "INTEGRATION_EXISTS"
            ? t`This scope already has a ${name} integration.`
            : t`The integration could not be saved. Try again.`
          : undefined;
  const signing = kind?.signingSecretDescription ?? null;

  const submit = () => {
    if (kindName === "") {
      setNoKind(true);
      return;
    }
    const signingKey = signing === null ? null : signingSecretKey || null;
    const changed = !sameConfig(configFields, config, initial);
    const configChange = changed
      ? { config: configInput(configFields, config) }
      : {};
    if (integration === undefined) {
      create.mutate({
        scopeId,
        kind: kindName,
        credentialKey: credentialKey || null,
        signingSecretKey: signingKey,
        ...configChange,
      });
    } else {
      update.mutate({
        integrationId: integration.id,
        ...(changed && expectedConfigRevision !== undefined
          ? { expectedConfigRevision }
          : {}),
        credentialKey: credentialKey || null,
        signingSecretKey: signingKey,
        ...configChange,
      });
    }
  };

  const secretOptions = (current: string) => [
    { value: NO_SECRET, label: t`None` },
    ...(current !== "" && !keys.includes(current)
      ? [{ value: current, label: current }]
      : []),
    ...keys.map((key) => ({ value: key, label: key })),
  ];

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {integration === undefined
              ? t`New integration`
              : t`Edit the ${name} integration`}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form
            id="integration-form"
            className="space-y-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!save.isPending) submit();
            }}
          >
            {integration === undefined ? (
              <>
                <Field>
                  <FieldLabel htmlFor={ids.kind}>
                    <Trans>Service</Trans>
                  </FieldLabel>
                  <OptionSelect
                    id={ids.kind}
                    value={kindName}
                    options={kinds.map((item) => ({
                      value: item.kind,
                      label: item.name,
                    }))}
                    onValueChange={(value) => {
                      setKindName(value);
                      setConfig(initial);
                      save.reset();
                    }}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor={ids.scope}>
                    <Trans>Scope</Trans>
                  </FieldLabel>
                  <ScopePicker
                    id={ids.scope}
                    value={scopeId}
                    scopes={scopes}
                    onValueChange={(value) => {
                      if (value === null) return;
                      const next = value;
                      const visible = ancestorIds(scopes, next);
                      const reachable = (key: string) =>
                        secrets.some(
                          (secret) =>
                            secret.key === key &&
                            visible.includes(secret.scopeId),
                        );
                      setScopeId(next);
                      if (!reachable(credentialKey)) setCredentialKey("");
                      if (!reachable(signingSecretKey)) setSigningSecretKey("");
                      save.reset();
                    }}
                  />
                </Field>
              </>
            ) : null}
            <Field data-invalid={missingIn === "credential"}>
              <FieldLabel htmlFor={ids.credential}>
                <Trans>Credential</Trans>
              </FieldLabel>
              <SearchableSelect
                label={t`Credential`}
                id={ids.credential}
                value={credentialKey || NO_SECRET}
                aria-invalid={missingIn === "credential"}
                aria-describedby={
                  missingIn === "credential"
                    ? `${ids.credentialHint} ${ids.keyError}`
                    : ids.credentialHint
                }
                options={secretOptions(credentialKey)}
                onValueChange={(value) => {
                  setCredentialKey(
                    value === null || value === NO_SECRET ? "" : value,
                  );
                  save.reset();
                }}
              />
              <FieldDescription id={ids.credentialHint}>
                {kind?.credentialDescription}
              </FieldDescription>
              {missingIn === "credential" ? (
                <FieldError id={ids.keyError}>{keyError}</FieldError>
              ) : null}
            </Field>
            {signing === null ? null : (
              <Field data-invalid={missingIn === "signing"}>
                <FieldLabel htmlFor={ids.signing}>
                  <Trans>Signing secret</Trans>
                </FieldLabel>
                <SearchableSelect
                  label={t`Signing secret`}
                  id={ids.signing}
                  value={signingSecretKey || NO_SECRET}
                  aria-invalid={missingIn === "signing"}
                  aria-describedby={
                    missingIn === "signing"
                      ? `${ids.signingHint} ${ids.keyError}`
                      : ids.signingHint
                  }
                  options={secretOptions(signingSecretKey)}
                  onValueChange={(value) => {
                    setSigningSecretKey(
                      value === null || value === NO_SECRET ? "" : value,
                    );
                    save.reset();
                  }}
                />
                <FieldDescription id={ids.signingHint}>
                  {signing}
                </FieldDescription>
                {missingIn === "signing" ? (
                  <FieldError id={ids.keyError}>{keyError}</FieldError>
                ) : null}
              </Field>
            )}
            {configFields.length === 0 ? null : (
              <ConfigFields
                fields={configFields}
                value={config}
                problem={
                  problemField === undefined || configProblem === undefined
                    ? undefined
                    : {
                        message: configProblem.message,
                        field: problemField.name,
                        rowKey: problemRowKey,
                        column: configProblem.column,
                      }
                }
                onChange={(next) => {
                  setConfig(next);
                  save.reset();
                }}
              />
            )}
            {error === undefined ? null : (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="integration-form"
            isPending={save.isPending}
          >
            {integration === undefined ? (
              <Trans>Create integration</Trans>
            ) : (
              <Trans>Save</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
