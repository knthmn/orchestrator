import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";

import { CopyField } from "@/components/page/CopyField";
import { FormDialog } from "@/components/page/FormDialog";
import { TextField } from "@/components/page/TextField";
import type { OAuthAppDto } from "@/definitions/oauth.defn";
import { orpc } from "@/lib/orpc";

export function SignInAppDialog({
  provider,
  app,
  redirectUri,
  onSaved,
  onClose,
}: {
  provider: "github" | "gitlab";
  app?: OAuthAppDto | undefined;
  redirectUri: string;
  onSaved: (name: string, reconnectRequired: number) => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const formId = useId();
  const service = provider === "github" ? "GitHub" : "GitLab";
  const appName = app?.name ?? "";
  const [name, setName] = useState(app?.name ?? service);
  const [clientId, setClientId] = useState(app?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [checked, setChecked] = useState(false);
  const onSuccess = async (reconnectRequired: number) => {
    await queryClient.invalidateQueries({ queryKey: orpc.oauth.key() });
    onSaved(name.trim(), reconnectRequired);
    onClose();
  };
  const create = useMutation(
    orpc.oauth.createApp.mutationOptions({ onSuccess: () => onSuccess(0) }),
  );
  const update = useMutation(
    orpc.oauth.updateApp.mutationOptions({
      onSuccess: (result) => onSuccess(result.reconnectRequired),
    }),
  );
  const save = app === undefined ? create : update;
  const problem =
    save.isError &&
    isDefinedError(save.error) &&
    save.error.code === "OAUTH_APP_INVALID"
      ? save.error.data
      : undefined;
  const nameError =
    checked && name.trim() === "" ? t`Enter a name.` : undefined;
  const clientIdError =
    checked && clientId.trim() === "" ? t`Enter the client ID.` : undefined;
  const secretError =
    checked && app === undefined && clientSecret.trim() === ""
      ? t`Enter the client secret.`
      : problem?.field === "clientSecret"
        ? problem.message
        : undefined;
  const error = save.isError
    ? problem !== undefined
      ? problem.field === "clientSecret"
        ? undefined
        : problem.message
      : t`The ${service} app could not be saved. Try again.`
    : undefined;
  return (
    <FormDialog
      title={app === undefined ? t`New ${service} app` : t`Edit ${appName}`}
      submitLabel={<Trans>Save app</Trans>}
      isPending={save.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (
          name.trim() === "" ||
          clientId.trim() === "" ||
          (app === undefined && clientSecret.trim() === "")
        ) {
          requestAnimationFrame(() => {
            document
              .getElementById(formId)
              ?.querySelector<HTMLElement>("[aria-invalid=true]")
              ?.focus();
          });
          return;
        }
        const fields = {
          name: name.trim(),
          clientId: clientId.trim(),
          scopes: "",
          clientAuth: "body" as const,
          pkce: true,
          extraParameters: [],
          identity: "userinfo" as const,
          identityIdField: "id",
          identityLabelField: "login",
          tokensExpire: false,
          ...(clientSecret.trim() === ""
            ? {}
            : { clientSecret: clientSecret.trim() }),
        };
        if (app === undefined) create.mutate({ provider, ...fields });
        else update.mutate({ appId: app.id, ...fields });
      }}
    >
      <div id={formId} className="contents">
        <p className="text-sm text-muted-foreground">
          <Trans>
            People sign in with it under Settings &gt; Integrations &gt; People
            to link their {service} account.
          </Trans>
        </p>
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
          hint={
            provider === "github" ? (
              <Trans>
                Enter it as the callback URL of a GitHub OAuth app or GitHub
                App. A GitHub App&apos;s client ID and secret work here.
              </Trans>
            ) : (
              <Trans>
                Enter it as the redirect URI of a GitLab application with the
                openid scope.
              </Trans>
            )
          }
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
        <TextField
          required={app === undefined}
          label={t`Client secret`}
          type="password"
          autoComplete="off"
          value={clientSecret}
          error={secretError}
          hint={
            app?.clientSecretSet === true
              ? t`Saved. Enter a new value to replace it.`
              : undefined
          }
          onChange={(event) => {
            setClientSecret(event.target.value);
          }}
        />
      </div>
    </FormDialog>
  );
}
