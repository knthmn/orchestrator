import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { ErrorState, SkeletonRows } from "@/components/page/ListStates";
import { TextField } from "@/components/page/TextField";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { ScopePicker } from "@/components/ui/scope-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { GOOGLE_IDENTITY_SCOPES } from "@/definitions/google/google";
import type {
  IntegrationCreateInput,
  IntegrationUpdateInput,
  IntegrationDto,
  IntegrationKindDto,
} from "@/definitions/integration.defn";
import type { OAuthProvider } from "@/definitions/oauth.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { client, orpc } from "@/lib/orpc";

import { AccessPreview } from "./AccessPreview";
import { useStartLink } from "./AccountConnection";
import {
  ConfigFields,
  configInput,
  initialConfig,
  sameConfig,
  submittedRowKey,
} from "./ConfigFields";
import {
  CredentialFields,
  credentialsFromForm,
  type AuthMode,
} from "./CredentialFields";
import { GitHubCommandDisclosure } from "./GitHubCommandDisclosure";
import { RequestedPermissions } from "./GooglePermissions";
import { ReachField } from "./ReachField";

const OAUTH_KIND = "oauth";
const GOOGLE_SERVICE = "oauth:google";

export function IntegrationDialog({
  integration,
  defaultScopeId,
  kinds,
  scopes,
  onSaved,
  onClose,
}: {
  integration?: IntegrationDto | undefined;
  defaultScopeId?: string | undefined;
  kinds: IntegrationKindDto[];
  scopes: ScopeDto[];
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
  const [provider, setProvider] = useState<OAuthProvider>("google");
  const [tab, setTab] = useState<"connection" | "permissions">("connection");
  const [includeDescendants, setIncludeDescendants] = useState(false);
  const linking = integration === undefined && kindName === OAUTH_KIND;
  const apps = useQuery({
    ...orpc.oauth.apps.queryOptions(),
    enabled: linking,
  });
  const [appId, setAppId] = useState("");
  const providerApps =
    apps.data?.apps.filter((app) => app.provider === provider) ?? [];
  const selectedApp =
    providerApps.find((app) => app.id === appId) ?? providerApps[0];
  const google = linking && provider === "google";
  const requested =
    google && selectedApp !== undefined
      ? selectedApp.scopes
          .split(/\s+/)
          .filter(
            (scope) => scope !== "" && !GOOGLE_IDENTITY_SCOPES.includes(scope),
          )
      : [];
  const link = useStartLink("new");
  const preview = useQuery({
    ...orpc.integrations.previewAccess.queryOptions({
      input: { scopeId, kind: kindName, includeDescendants, commandGrants: [] },
    }),
    enabled: integration === undefined && kindName !== "" && scopeId !== "",
    refetchOnWindowFocus: false,
    retry: false,
  });
  const [name, setName] = useState(integration?.name ?? "");
  const [removeCredential, setRemoveCredential] = useState(false);
  const [mode, setMode] = useState<AuthMode>(
    integration?.authMode === "github_app" || integration?.authMode === "token"
      ? integration.authMode
      : kindName === "github"
        ? "github_app"
        : "token",
  );
  const form = useRef<HTMLFormElement>(null);
  const ids = { scope: useId(), kind: useId(), mode: useId(), app: useId() };
  const [noKind, setNoKind] = useState(false);
  const kind = kinds.find((item) => item.kind === kindName);
  const configFields = integration?.configFields ?? kind?.configFields ?? [];
  const [initial] = useState(() =>
    initialConfig(integration?.configFields ?? []),
  );
  const [config, setConfig] = useState(initial);
  const [expectedConfigRevision] = useState(integration?.configRevision);
  const serviceName = kind?.name ?? integration?.kindName ?? kindName;
  const readCredentials = () => {
    if (form.current === null) throw new Error("Form closed");
    return credentialsFromForm(form.current);
  };
  const onSuccess = async () => {
    await queryClient.invalidateQueries({ queryKey: orpc.integrations.key() });
    onSaved(name.trim());
    onClose();
  };
  const create = useMutation({
    ...orpc.integrations.create.mutationOptions({ onSuccess }),
    mutationFn: (input: IntegrationCreateInput) =>
      client.integrations.create({ ...input, ...readCredentials() }),
    retry: false,
    networkMode: "always",
  });
  const update = useMutation({
    ...orpc.integrations.update.mutationOptions({
      onSuccess,
      onError: async (error) => {
        if (isDefinedError(error) && error.code === "INTEGRATION_CHANGED") {
          await queryClient.invalidateQueries({
            queryKey: orpc.integrations.list.key(),
          });
        }
      },
    }),
    mutationFn: (input: IntegrationUpdateInput) =>
      client.integrations.update({ ...input, ...readCredentials() }),
    retry: false,
    networkMode: "always",
  });
  const saveIntegration = integration === undefined ? create : update;
  const save = linking ? link : saveIntegration;
  const staleConfig =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "INTEGRATION_CHANGED";
  const configProblem =
    saveIntegration.isError &&
    isDefinedError(saveIntegration.error) &&
    saveIntegration.error.code === "CONFIG_INVALID"
      ? saveIntegration.error.data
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
        : linking && apps.isSuccess && selectedApp === undefined
          ? provider === "google"
            ? t`Add a Google app in Settings > OAuth apps first.`
            : t`Add an OAuth app in Settings > OAuth apps first.`
          : link.isError
            ? isDefinedError(link.error) &&
              link.error.code === "OAUTH_APP_NOT_FOUND"
              ? t`The OAuth app was deleted. Choose another.`
              : t`Sign-in could not start. Try again.`
            : save.isError
              ? isDefinedError(save.error) &&
                save.error.code === "INTEGRATION_EXISTS"
                ? t`This scope already has a ${serviceName} integration.`
                : t`The integration could not be saved. Try again.`
              : undefined;
  const signing =
    kind?.signingSecretDescription ?? integration?.signingSecretDescription;

  const submit = () => {
    if (kindName === "") {
      setNoKind(true);
      return;
    }

    const changed = !sameConfig(configFields, config, initial);
    const configChange = changed
      ? { config: configInput(configFields, config) }
      : {};
    if (linking) {
      if (!preview.isSuccess || preview.isFetching || !selectedApp) return;
      link.mutate({
        appId: selectedApp.id,
        scopeId,
        includeDescendants,
        expectedAccessRevision: preview.data.revision,
        ...(name.trim() === "" ? {} : { name: name.trim() }),
      });
      return;
    }
    if (integration === undefined) {
      if (!preview.isSuccess || preview.isFetching) return;
      create.mutate({
        includeDescendants,
        commandGrants: [],
        expectedAccessRevision: preview.data.revision,
        scopeId,
        kind: kindName,
        name: name.trim(),
        authMode: mode,
        ...configChange,
      });
    } else {
      update.mutate({
        integrationId: integration.id,
        ...(removeCredential ? { credentialValue: null } : {}),
        ...(changed && expectedConfigRevision !== undefined
          ? { expectedConfigRevision }
          : {}),
        ...(name.trim() === integration.name ? {} : { name: name.trim() }),
        ...(mode === integration.authMode ? {} : { authMode: mode }),
        ...configChange,
      });
    }
  };

  const fields = (
    <fieldset className="space-y-3" disabled={save.isPending}>
      {integration === undefined ? (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={ids.kind}>
            <Trans>Service</Trans>
          </FieldLabel>
          <SearchableSelect
            search={false}
            required
            label={t`Service`}
            id={ids.kind}
            value={
              kindName === OAUTH_KIND && provider === "google"
                ? GOOGLE_SERVICE
                : kindName
            }
            options={kinds.flatMap((item) =>
              item.kind === OAUTH_KIND
                ? [
                    { value: GOOGLE_SERVICE, label: t`Google account` },
                    {
                      value: OAUTH_KIND,
                      label: t`Custom OAuth account`,
                    },
                  ]
                : [{ value: item.kind, label: item.name }],
            )}
            onValueChange={(choice) => {
              const value = choice === GOOGLE_SERVICE ? OAUTH_KIND : choice;
              setProvider(choice === GOOGLE_SERVICE ? "google" : "generic");
              setAppId("");
              setKindName(value);
              setMode(value === "github" ? "github_app" : "token");
              setNoKind(false);
              setConfig(initial);
              save.reset();
            }}
          />
        </Field>
      ) : null}
      {linking ? (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={ids.app}>
            {google ? <Trans>Google app</Trans> : <Trans>OAuth app</Trans>}
          </FieldLabel>
          {apps.isError ? (
            <ErrorState
              message={t`OAuth apps could not be loaded.`}
              onRetry={() => void apps.refetch()}
              isRetrying={apps.isFetching}
            />
          ) : apps.data === undefined ? (
            <SkeletonRows label={t`Loading OAuth apps…`} />
          ) : (
            <SearchableSelect
              required
              label={google ? t`Google app` : t`OAuth app`}
              id={ids.app}
              value={selectedApp?.id ?? null}
              options={providerApps.map((app) => ({
                value: app.id,
                label: app.name,
              }))}
              onValueChange={(value) => {
                setAppId(value);
                link.reset();
              }}
            />
          )}
        </Field>
      ) : null}
      <TextField
        required={!linking}
        pattern={linking ? undefined : ".*\\S.*"}
        maxLength={200}
        className="gap-1.5"
        label={t`Connection name`}
        hint={linking ? t`Defaults to the account you sign in as.` : undefined}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      {integration === undefined ? (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={ids.scope}>
            <Trans>Owner scope</Trans>
          </FieldLabel>
          <ScopePicker
            label={t`Owner scope`}
            id={ids.scope}
            value={scopeId}
            scopes={scopes}
            onValueChange={(value) => {
              setScopeId(value);
              save.reset();
            }}
          />
        </Field>
      ) : null}
      {integration === undefined && (
        <>
          <ReachField
            native
            value={includeDescendants}
            onChange={setIncludeDescendants}
          />
          {preview.isError ? (
            <ErrorState
              message={
                isDefinedError(preview.error) &&
                preview.error.code === "INTEGRATION_EXISTS"
                  ? t`This scope already has a ${serviceName} integration.`
                  : t`Access changes could not be loaded.`
              }
              onRetry={() => void preview.refetch()}
              isRetrying={preview.isFetching}
            />
          ) : !preview.data || preview.isFetching ? (
            <SkeletonRows label={t`Loading access changes`} />
          ) : (
            <AccessPreview
              draftName={name}
              data={preview.data}
              native
              scopes={scopes}
              grants={[]}
            />
          )}
        </>
      )}
      {kindName === "github" && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor={ids.mode}>
            <Trans>Authentication</Trans>
          </FieldLabel>
          <SearchableSelect<AuthMode>
            search={false}
            required
            label={t`Authentication`}
            disabled={removeCredential}
            id={ids.mode}
            value={mode}
            options={[
              { value: "github_app", label: t`GitHub App` },
              { value: "token", label: t`Personal access token` },
            ]}
            onValueChange={(value: AuthMode) => {
              setMode(value);
              save.reset();
            }}
          />
        </Field>
      )}
      {kindName === "github" && integration === undefined && (
        <p className="text-sm text-muted-foreground">
          <Trans>Native tools do not grant gh or Git command access.</Trans>
        </p>
      )}
      {kindName === "gitlab" && integration === undefined && (
        <p className="text-sm text-muted-foreground">
          <Trans>Native tools do not grant glab or Git command access.</Trans>
        </p>
      )}
      {kindName === "github" &&
        integration &&
        mode !== integration.authMode && (
          <p className="text-sm text-muted-foreground">
            <GitHubCommandDisclosure mode={mode} />
          </p>
        )}
      {linking ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            You sign in at the provider in this tab and own the connection.
            Command access needs a separate grant.
          </Trans>
        </p>
      ) : (
        <CredentialFields
          key={`${kindName}:${mode}`}
          kind={kindName}
          remove={removeCredential}
          onRemoveChange={setRemoveCredential}
          mode={mode}
          signing={signing != null || kindName === "github"}
          replace={
            integration?.authMode === mode &&
            integration?.credential?.valueSet === true
          }
          signingSet={integration?.signingSecret?.valueSet === true}
          modeChanged={
            integration !== undefined && integration.authMode !== mode
          }
        />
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
    </fieldset>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.isPending) onClose();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>
            {integration === undefined
              ? t`New integration`
              : t`Edit connection`}
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <form
            id="integration-form"
            ref={form}
            onSubmit={(event) => {
              event.preventDefault();
              if (!save.isPending) submit();
            }}
          >
            {google ? (
              <Tabs
                value={tab}
                onValueChange={(value: "connection" | "permissions") => {
                  setTab(value);
                }}
              >
                <TabsList>
                  <TabsTab value="connection">
                    <Trans>Connection</Trans>
                  </TabsTab>
                  <TabsTab value="permissions">
                    <Trans>Permissions</Trans>{" "}
                    <span className="text-muted-foreground tabular-nums">
                      {requested.length}
                    </span>
                  </TabsTab>
                </TabsList>
                <TabsPanel value="connection" keepMounted>
                  {fields}
                </TabsPanel>
                <TabsPanel value="permissions">
                  <RequestedPermissions scopes={requested} />
                </TabsPanel>
              </Tabs>
            ) : null}
            {google ? null : fields}
            {error === undefined ? null : (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {error}
              </p>
            )}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="submit"
            form="integration-form"
            disabled={
              (integration === undefined &&
                (!preview.isSuccess || preview.isFetching)) ||
              (linking && selectedApp === undefined)
            }
            isPending={save.isPending}
          >
            {linking ? (
              <Trans>Continue to sign in</Trans>
            ) : integration === undefined ? (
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
