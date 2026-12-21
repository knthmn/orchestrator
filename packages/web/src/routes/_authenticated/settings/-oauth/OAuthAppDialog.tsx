import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useId, useState } from "react";

import { CopyField } from "@/components/page/CopyField";
import { FormDialog } from "@/components/page/FormDialog";
import { TextField } from "@/components/page/TextField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  OAUTH_PARAMETERS_MAX,
  type OAuthAppDto,
  type OAuthAppField,
  type OAuthClientAuth,
  type OAuthIdentity,
} from "@/definitions/oauth.defn";
import { orpc } from "@/lib/orpc";

type Parameter = { key: number; name: string; value: string };

const BASIC_FIELDS = new Set<OAuthAppField>([
  "issuerUrl",
  "clientSecret",
  "scopes",
  "resourceOrigins",
]);

function urlOrigin(value: string) {
  return URL.canParse(value) ? new URL(value).origin : value;
}

export function OAuthAppDialog({
  app,
  redirectUri,
  onSaved,
  onClose,
}: {
  app?: OAuthAppDto | undefined;
  redirectUri: string;
  onSaved: (name: string, reconnectRequired: number) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const appName = app?.name ?? "";
  const ids = {
    auth: useId(),
    identity: useId(),
    advanced: useId(),
    form: useId(),
    pkce: useId(),
    expire: useId(),
  };
  const [name, setName] = useState(app?.name ?? "");
  const [issuerUrl, setIssuerUrl] = useState(app?.issuerUrl ?? "");
  const [clientId, setClientId] = useState(app?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [scopes, setScopes] = useState(app?.scopes ?? "openid email");
  const [resourceOrigins, setResourceOrigins] = useState(
    app?.resourceOrigins.join(" ") ?? "",
  );
  const [advanced, setAdvanced] = useState(
    app !== undefined && app.issuerUrl === null,
  );
  const storedEndpoints = {
    authorizationEndpoint: app?.authorizationEndpoint ?? "",
    tokenEndpoint: app?.tokenEndpoint ?? "",
    revocationEndpoint: app?.revocationEndpoint ?? "",
    userinfoEndpoint: app?.userinfoEndpoint ?? "",
  };
  const [endpoints, setEndpoints] = useState(storedEndpoints);
  const [clientAuth, setClientAuth] = useState<OAuthClientAuth>(
    app?.clientAuth ?? "header",
  );
  const [pkce, setPkce] = useState(app?.pkce ?? true);
  const [identity, setIdentity] = useState<OAuthIdentity>(
    app?.identity ?? "id_token",
  );
  const [identityIdField, setIdentityIdField] = useState(
    app?.identityIdField || "sub",
  );
  const [identityLabelField, setIdentityLabelField] = useState(
    app?.identityLabelField || "email",
  );
  const [tokensExpire, setTokensExpire] = useState(app?.tokensExpire ?? true);
  const [nextKey, setNextKey] = useState(app?.extraParameters.length ?? 0);
  const [parameters, setParameters] = useState<Parameter[]>(
    app?.extraParameters.map((item, key) => ({ key, ...item })) ?? [],
  );
  const issuer = issuerUrl.trim();
  const issuerChanged = app !== undefined && issuer !== (app.issuerUrl ?? "");
  const discovering = issuer !== "" && (app === undefined || issuerChanged);
  const reconnects =
    app !== undefined &&
    (clientId.trim() !== app.clientId ||
      identity !== app.identity ||
      (identity !== "none" && identityIdField.trim() !== app.identityIdField) ||
      (identity === "id_token" && issuer !== (app.issuerUrl ?? "")) ||
      (!discovering &&
        (endpoints.authorizationEndpoint.trim() !== app.authorizationEndpoint ||
          urlOrigin(endpoints.revocationEndpoint.trim()) !==
            urlOrigin(app.revocationEndpoint ?? "") ||
          endpoints.tokenEndpoint.trim() !== app.tokenEndpoint ||
          (identity === "userinfo" &&
            endpoints.userinfoEndpoint.trim() !==
              (app.userinfoEndpoint ?? "")))))
      ? app.connections.length
      : 0;
  const mayReconnect =
    reconnects === 0 && discovering && app !== undefined
      ? app.connections.length
      : 0;
  const onSuccess = async (reconnectRequired: number) => {
    await queryClient.invalidateQueries({ queryKey: orpc.oauth.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.integrations.key() });
    onSaved(name.trim(), reconnectRequired);
    onClose();
  };
  const focusFirstError = () => {
    requestAnimationFrame(() => {
      document
        .getElementById(ids.form)
        ?.querySelector<HTMLElement>("[aria-invalid=true]")
        ?.focus();
    });
  };
  const showField = (target: OAuthAppField | undefined) => {
    if (target === undefined) return;
    if (!BASIC_FIELDS.has(target)) setAdvanced(true);
    focusFirstError();
  };
  const create = useMutation(
    orpc.oauth.createApp.mutationOptions({
      onSuccess: () => onSuccess(0),
      onError: (failure) => {
        if (isDefinedError(failure) && failure.code === "OAUTH_APP_INVALID")
          showField(failure.data.field);
      },
    }),
  );
  const update = useMutation(
    orpc.oauth.updateApp.mutationOptions({
      onSuccess: (result) => onSuccess(result.reconnectRequired),
      onError: (failure) => {
        if (isDefinedError(failure) && failure.code === "OAUTH_APP_INVALID")
          showField(failure.data.field);
      },
    }),
  );
  const save = app === undefined ? create : update;
  const fields = {
    name: name.trim(),
    issuerUrl: issuer,
    clientId: clientId.trim(),
    scopes,
    resourceOrigins,
    ...(discovering && !advanced
      ? {}
      : Object.fromEntries(
          Object.entries(endpoints).map(([key, value]) => [key, value.trim()]),
        )),
    clientAuth,
    pkce,
    extraParameters: parameters
      .filter((item) => item.name.trim() !== "")
      .map(({ name: key, value }) => ({ name: key.trim(), value })),
    identity,
    identityIdField: identity === "none" ? "" : identityIdField.trim(),
    identityLabelField: identity === "none" ? "" : identityLabelField.trim(),
    tokensExpire,
  };
  const problem =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "OAUTH_APP_INVALID"
      ? save.error.data
      : undefined;
  const [checked, setChecked] = useState(false);
  const nameError =
    checked && name.trim() === "" ? t`Enter a name.` : undefined;
  const clientIdError =
    checked && clientId.trim() === "" ? t`Enter the client ID.` : undefined;
  const field = problem?.field;
  const fieldError = (target: OAuthAppField) =>
    field === target ? problem?.message : undefined;
  const error = save.isError
    ? problem !== undefined
      ? problem.field === undefined
        ? problem.message
        : undefined
      : t`The OAuth app could not be saved. Check the URLs and parameter names, then try again.`
    : undefined;
  return (
    <FormDialog
      title={app === undefined ? t`New OAuth app` : t`Edit ${appName}`}
      submitLabel={<Trans>Save app</Trans>}
      isPending={save.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (name.trim() === "" || clientId.trim() === "") {
          focusFirstError();
          return;
        }
        if (app === undefined)
          create.mutate({
            ...fields,
            ...(clientSecret.trim() === ""
              ? {}
              : { clientSecret: clientSecret.trim() }),
          });
        else
          update.mutate({
            appId: app.id,
            ...fields,
            ...(clientSecret.trim() === ""
              ? {}
              : { clientSecret: clientSecret.trim() }),
          });
      }}
    >
      <div id={ids.form} className="contents">
        <TextField
          required
          maxLength={200}
          label={t`Name`}
          value={name}
          error={nameError}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <CopyField
          label={t`Redirect URI`}
          value={redirectUri}
          hint={<Trans>Register this redirect URI at the provider.</Trans>}
        />
        <TextField
          label={t`Issuer URL`}
          type="url"
          value={issuerUrl}
          placeholder="https://"
          inputClassName="font-mono"
          hint={t`Finds the endpoints through OpenID Connect or OAuth discovery. Leave it empty to enter them under advanced settings.`}
          error={fieldError("issuerUrl")}
          onChange={(event) => {
            const next = event.target.value.trim();
            const nextDiscovers =
              next !== "" &&
              (app === undefined || next !== (app.issuerUrl ?? ""));
            if (app !== undefined && nextDiscovers !== discovering)
              setEndpoints(
                nextDiscovers
                  ? {
                      authorizationEndpoint: "",
                      tokenEndpoint: "",
                      revocationEndpoint: "",
                      userinfoEndpoint: "",
                    }
                  : storedEndpoints,
              );
            if (next === "" && app !== undefined) setAdvanced(true);
            setIssuerUrl(event.target.value);
            save.reset();
          }}
        />
        <TextField
          required
          label={t`Client ID`}
          value={clientId}
          error={clientIdError}
          inputClassName="font-mono"
          onChange={(event) => {
            setClientId(event.target.value);
          }}
        />
        {clientAuth === "none" ? null : (
          <TextField
            label={t`Client secret`}
            type="password"
            autoComplete="off"
            value={clientSecret}
            error={fieldError("clientSecret")}
            hint={
              app?.clientSecretSet === true
                ? t`Saved. Enter a new value to replace it. A new secret keeps account connections.`
                : undefined
            }
            onChange={(event) => {
              setClientSecret(event.target.value);
            }}
          />
        )}
        <TextField
          label={t`Scopes`}
          value={scopes}
          inputClassName="font-mono"
          hint={t`Separated by spaces. Existing connections show added scopes as missing until reconnected.`}
          error={fieldError("scopes")}
          onChange={(event) => {
            setScopes(event.target.value);
          }}
        />
        <TextField
          label={t`Resource origins`}
          value={resourceOrigins}
          placeholder="https://api.example.com"
          inputClassName="font-mono"
          hint={t`Agent commands can send the access token only to these origins, separated by spaces. Without them, agents cannot run commands with this app's connections.`}
          error={fieldError("resourceOrigins")}
          onChange={(event) => {
            setResourceOrigins(event.target.value);
          }}
        />
        <Button
          type="button"
          variant="ghost"
          className="w-fit"
          aria-expanded={advanced}
          aria-controls={ids.advanced}
          onClick={() => {
            setAdvanced(!advanced);
          }}
        >
          {advanced ? (
            <ChevronDownIcon aria-hidden />
          ) : (
            <ChevronRightIcon aria-hidden />
          )}
          <Trans>Advanced settings</Trans>
        </Button>
        {advanced ? (
          <div id={ids.advanced} className="grid gap-4 border-t pt-4">
            {discovering ? (
              <p className="text-sm text-muted-foreground">
                <Trans>
                  Endpoints left empty are discovered from the issuer on save.
                </Trans>
              </p>
            ) : null}
            <TextField
              label={t`Authorization endpoint`}
              type="url"
              value={endpoints.authorizationEndpoint}
              inputClassName="font-mono"
              error={fieldError("authorizationEndpoint")}
              onChange={(event) => {
                setEndpoints({
                  ...endpoints,
                  authorizationEndpoint: event.target.value,
                });
              }}
            />
            <TextField
              label={t`Token endpoint`}
              type="url"
              value={endpoints.tokenEndpoint}
              inputClassName="font-mono"
              error={fieldError("tokenEndpoint")}
              onChange={(event) => {
                setEndpoints({
                  ...endpoints,
                  tokenEndpoint: event.target.value,
                });
              }}
            />
            <TextField
              label={t`Revocation endpoint`}
              type="url"
              value={endpoints.revocationEndpoint}
              inputClassName="font-mono"
              hint={t`Optional. Unlink revokes tokens here.`}
              onChange={(event) => {
                setEndpoints({
                  ...endpoints,
                  revocationEndpoint: event.target.value,
                });
              }}
            />
            <TextField
              label={t`Userinfo endpoint`}
              type="url"
              value={endpoints.userinfoEndpoint}
              inputClassName="font-mono"
              error={fieldError("userinfoEndpoint")}
              onChange={(event) => {
                setEndpoints({
                  ...endpoints,
                  userinfoEndpoint: event.target.value,
                });
              }}
            />
            <Field>
              <FieldLabel htmlFor={ids.auth}>
                <Trans>Client authentication</Trans>
              </FieldLabel>
              <SearchableSelect<OAuthClientAuth>
                search={false}
                required
                label={t`Client authentication`}
                id={ids.auth}
                value={clientAuth}
                options={[
                  { value: "header", label: t`Secret in Authorization header` },
                  { value: "body", label: t`Secret in request body` },
                  { value: "none", label: t`None (public client)` },
                ]}
                onValueChange={setClientAuth}
              />
            </Field>
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id={ids.pkce}

                checked={pkce}
                onCheckedChange={(checked) => {
                  setPkce(checked);
                }}
              />
              <FieldLabel htmlFor={ids.pkce}>
                <Trans>Use PKCE (S256)</Trans>
              </FieldLabel>
              {fieldError("pkce") === undefined ? null : (
                <FieldError role="status">{fieldError("pkce")}</FieldError>
              )}
            </Field>
            <Field>
              <FieldLabel htmlFor={ids.identity}>
                <Trans>Account identity</Trans>
              </FieldLabel>
              <SearchableSelect<OAuthIdentity>
                search={false}
                required
                label={t`Account identity`}
                id={ids.identity}
                value={identity}
                options={[
                  { value: "id_token", label: t`ID token claims` },
                  { value: "userinfo", label: t`Userinfo endpoint fields` },
                  { value: "none", label: t`Do not verify the account` },
                ]}
                onValueChange={(value) => {
                  setIdentity(value);
                  if (value === "userinfo" && identityIdField === "sub")
                    setIdentityIdField("id");
                }}
              />
              {identity === "none" ? (
                <FieldDescription>
                  <Trans>
                    Connections show Account not verified, and a reconnect can
                    switch the account.
                  </Trans>
                </FieldDescription>
              ) : null}
            </Field>
            {identity === "none" ? null : (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label={t`Account ID field`}
                  value={identityIdField}
                  inputClassName="font-mono"
                  error={fieldError("identityIdField")}
                  onChange={(event) => {
                    setIdentityIdField(event.target.value);
                  }}
                />
                <TextField
                  label={t`Account label field`}
                  value={identityLabelField}
                  inputClassName="font-mono"
                  onChange={(event) => {
                    setIdentityLabelField(event.target.value);
                  }}
                />
              </div>
            )}
            <Field>
              <FieldLabel>
                <Trans>Extra authorization parameters</Trans>
              </FieldLabel>
              {parameters.map((item, index) => {
                const position = String(index + 1);
                return (
                  <div
                    key={item.key}
                    className="grid grid-cols-[1fr_1fr_auto] items-center gap-2"
                  >
                    <Input
                      value={item.name}
                      className="font-mono"
                      aria-label={t`Parameter ${position} name`}
                      onChange={(event) => {
                        setParameters(
                          parameters.map((row) =>
                            row.key === item.key
                              ? { ...row, name: event.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                    <Input
                      value={item.value}
                      className="font-mono"
                      aria-label={t`Parameter ${position} value`}
                      onChange={(event) => {
                        setParameters(
                          parameters.map((row) =>
                            row.key === item.key
                              ? { ...row, value: event.target.value }
                              : row,
                          ),
                        );
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t`Remove parameter ${position}`}
                      onClick={() => {
                        setParameters(
                          parameters.filter((row) => row.key !== item.key),
                        );
                      }}
                    >
                      <Trash2Icon aria-hidden />
                    </Button>
                  </div>
                );
              })}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-fit"
                disabled={parameters.length >= OAUTH_PARAMETERS_MAX}
                onClick={() => {
                  setParameters([
                    ...parameters,
                    { key: nextKey, name: "", value: "" },
                  ]);
                  setNextKey(nextKey + 1);
                }}
              >
                <PlusIcon aria-hidden />
                <Trans>Add parameter</Trans>
              </Button>
            </Field>
            <Field orientation="horizontal" className="w-auto">
              <Checkbox
                id={ids.expire}

                checked={!tokensExpire}
                onCheckedChange={(checked) => {
                  setTokensExpire(!checked);
                }}
              />
              <FieldLabel htmlFor={ids.expire}>
                <Trans>Access tokens do not expire</Trans>
              </FieldLabel>
            </Field>
          </div>
        ) : null}
        <div role="status">
          {reconnects > 0 || mayReconnect > 0 ? (
            <p className="flex gap-2 text-sm">
              <AlertTriangleIcon
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-attention"
              />
              <span>
                {reconnects > 0 ? (
                  <Plural
                    value={reconnects}
                    one="Saving requires # account connection to reconnect."
                    other="Saving requires # account connections to reconnect."
                  />
                ) : (
                  <Plural
                    value={mayReconnect}
                    one="If the new issuer has other endpoints, # account connection must reconnect."
                    other="If the new issuer has other endpoints, # account connections must reconnect."
                  />
                )}
              </span>
            </p>
          ) : null}
        </div>
      </div>
    </FormDialog>
  );
}
