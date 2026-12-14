import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useId, useState } from "react";

import { FormDialog } from "@/components/page/FormDialog";
import { TextField } from "@/components/page/TextField";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { OptionSelect } from "@/components/ui/option-select";
import {
  OAUTH_PARAMETERS_MAX,
  type OAuthAppDto,
  type OAuthClientAuth,
  type OAuthIdentity,
} from "@/definitions/oauth.defn";
import { orpc } from "@/lib/orpc";

type Parameter = { key: number; name: string; value: string };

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
    redirect: useId(),
    advanced: useId(),
    pkce: useId(),
    expire: useId(),
  };
  const [name, setName] = useState(app?.name ?? "");
  const [issuerUrl, setIssuerUrl] = useState(app?.issuerUrl ?? "");
  const [clientId, setClientId] = useState(app?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [scopes, setScopes] = useState(app?.scopes ?? "openid email");
  const [advanced, setAdvanced] = useState(
    app !== undefined && app.issuerUrl === null,
  );
  const [endpoints, setEndpoints] = useState({
    authorizationEndpoint: app?.authorizationEndpoint ?? "",
    tokenEndpoint: app?.tokenEndpoint ?? "",
    revocationEndpoint: app?.revocationEndpoint ?? "",
    userinfoEndpoint: app?.userinfoEndpoint ?? "",
  });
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
  const issuerChanged =
    app !== undefined && issuerUrl !== (app.issuerUrl ?? "");
  const reconnects =
    app !== undefined &&
    (clientId !== app.clientId ||
      clientAuth !== app.clientAuth ||
      identity !== app.identity ||
      (identity !== "none" && identityIdField !== app.identityIdField) ||
      (!issuerChanged &&
        (endpoints.authorizationEndpoint !== app.authorizationEndpoint ||
          endpoints.tokenEndpoint !== app.tokenEndpoint)))
      ? app.connections.length
      : 0;
  const onSuccess = async (reconnectRequired: number) => {
    await queryClient.invalidateQueries({ queryKey: orpc.oauth.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.integrations.key() });
    onSaved(name.trim(), reconnectRequired);
    onClose();
  };
  const create = useMutation(
    orpc.oauth.createApp.mutationOptions({
      onSuccess: () => onSuccess(0),
    }),
  );
  const update = useMutation(
    orpc.oauth.updateApp.mutationOptions({
      onSuccess: (result) => onSuccess(result.reconnectRequired),
    }),
  );
  const save = app === undefined ? create : update;
  const fields = {
    name: name.trim(),
    issuerUrl: issuerUrl.trim(),
    clientId: clientId.trim(),
    scopes,
    ...(issuerChanged || !advanced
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
  const error = save.isError
    ? isDefinedError(save.error) && save.error.code === "OAUTH_APP_INVALID"
      ? save.error.data.message
      : t`The OAuth app could not be saved. Check the fields and try again.`
    : undefined;
  return (
    <FormDialog
      title={app === undefined ? t`New OAuth app` : t`Edit ${appName}`}
      submitLabel={<Trans>Save app</Trans>}
      submitDisabled={name.trim() === "" || clientId.trim() === ""}
      isPending={save.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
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
      <TextField
        required
        maxLength={200}
        label={t`Name`}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <Field>
        <FieldLabel htmlFor={ids.redirect}>
          <Trans>Redirect URI</Trans>
        </FieldLabel>
        <Input
          id={ids.redirect}
          readOnly
          value={redirectUri}
          className="font-mono"
          onFocus={(event) => {
            event.currentTarget.select();
          }}
        />
        <FieldDescription>
          <Trans>Register this redirect URI at the provider.</Trans>
        </FieldDescription>
      </Field>
      <TextField
        label={t`Issuer URL`}
        type="url"
        value={issuerUrl}
        placeholder="https://"
        inputClassName="font-mono"
        hint={t`Finds the endpoints through OpenID Connect or OAuth discovery. Leave it empty to enter them under Advanced.`}
        onChange={(event) => {
          setIssuerUrl(event.target.value);
          save.reset();
        }}
      />
      <TextField
        required
        label={t`Client ID`}
        value={clientId}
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
          placeholder={
            app?.clientSecretSet === true
              ? t`Saved. Enter a new value to replace it.`
              : undefined
          }
          hint={
            app === undefined
              ? undefined
              : t`A new secret keeps account connections.`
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
        onChange={(event) => {
          setScopes(event.target.value);
        }}
      />
      <Field orientation="horizontal" className="w-auto">
        <Checkbox
          id={ids.advanced}

          checked={advanced}
          onCheckedChange={(checked) => {
            setAdvanced(checked);
          }}
        />
        <FieldLabel htmlFor={ids.advanced}>
          <Trans>Show advanced settings</Trans>
        </FieldLabel>
      </Field>
      {advanced ? (
        <div className="grid gap-4 border-t pt-4">
          {issuerChanged ? (
            <p className="text-sm text-muted-foreground">
              <Trans>
                Endpoints are discovered again from the new issuer on save.
              </Trans>
            </p>
          ) : (
            <>
              <TextField
                label={t`Authorization endpoint`}
                type="url"
                value={endpoints.authorizationEndpoint}
                inputClassName="font-mono"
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
                onChange={(event) => {
                  setEndpoints({
                    ...endpoints,
                    userinfoEndpoint: event.target.value,
                  });
                }}
              />
            </>
          )}
          <Field>
            <FieldLabel htmlFor={ids.auth}>
              <Trans>Client authentication</Trans>
            </FieldLabel>
            <OptionSelect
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
          </Field>
          <Field>
            <FieldLabel htmlFor={ids.identity}>
              <Trans>Account identity</Trans>
            </FieldLabel>
            <OptionSelect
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
      {reconnects > 0 ? (
        <p className="text-sm text-attention">
          <Plural
            value={reconnects}
            one="Saving requires # account connection to reconnect."
            other="Saving requires # account connections to reconnect."
          />
        </p>
      ) : null}
    </FormDialog>
  );
}
