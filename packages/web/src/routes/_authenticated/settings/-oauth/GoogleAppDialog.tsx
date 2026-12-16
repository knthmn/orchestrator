import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import { useId, useState } from "react";

import { CopyField } from "@/components/page/CopyField";
import { FormDialog } from "@/components/page/FormDialog";
import { TextField } from "@/components/page/TextField";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { MultiSelect } from "@/components/ui/searchable-select";
import {
  GOOGLE_IDENTITY_SCOPES,
  GOOGLE_TOOL_SCOPES,
  googleScope,
  googleScopes,
  shortGoogleScope,
} from "@/definitions/google/google";
import {
  type OAuthAppDto,
  PUSH_SERVICE_ACCOUNT_PATTERN,
  PUSH_TOPIC_PATTERN,
} from "@/definitions/oauth.defn";
import { orpc } from "@/lib/orpc";

import { GmailPushFields } from "./GmailPushFields";

const toolScopes = new Set(GOOGLE_TOOL_SCOPES);

function chosenScopes(app: OAuthAppDto | undefined): string[] {
  if (app === undefined) return GOOGLE_TOOL_SCOPES;
  return app.scopes
    .split(/\s+/)
    .filter((scope) => scope !== "" && !GOOGLE_IDENTITY_SCOPES.includes(scope));
}

function ChosenScopes({
  value,
  onRemove,
}: {
  value: string[];
  onRemove: (scope: string) => void;
}) {
  const { t } = useLingui();
  return value.length === 0 ? null : (
    <ul className="divide-y border-y">
      {value.map((scope) => {
        const entry = googleScope(scope);
        const name = shortGoogleScope(scope);
        return (
          <li key={scope} className="flex items-center gap-2 py-1.5 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block">
                {entry.api}: {entry.description}
              </span>
              <span className="block truncate font-mono text-xs text-muted-foreground">
                {name}
              </span>
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t`Remove ${name}`}
              onClick={() => {
                onRemove(scope);
              }}
            >
              <XIcon aria-hidden />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function GoogleAppDialog({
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
  const formId = useId();
  const permissionsId = useId();
  const appName = app?.name ?? "";
  const [name, setName] = useState(app?.name ?? "Google");
  const [clientId, setClientId] = useState(app?.clientId ?? "");
  const [clientSecret, setClientSecret] = useState("");
  const [scopes, setScopes] = useState(() => chosenScopes(app));
  const [checked, setChecked] = useState(false);
  const [pushTopic, setPushTopic] = useState(app?.push?.topic ?? "");
  const [pushServiceAccount, setPushServiceAccount] = useState(
    app?.push?.serviceAccount ?? "",
  );
  const toolGroup = t`Used by Orchestrator tools`;
  const options = [
    ...googleScopes
      .filter((entry) => toolScopes.has(entry.scope))
      .map((entry) => ({ ...entry, group: toolGroup })),
    ...googleScopes
      .filter((entry) => !toolScopes.has(entry.scope))
      .map((entry) => ({ ...entry, group: entry.api })),
  ].map((entry) => ({
    value: entry.scope,
    label: entry.description,
    description: shortGoogleScope(entry.scope),
    group: entry.group,
    keywords: `${entry.api} ${entry.scope}`,
  }));
  const onSuccess = async (reconnectRequired: number) => {
    await queryClient.invalidateQueries({ queryKey: orpc.oauth.key() });
    await queryClient.invalidateQueries({ queryKey: orpc.integrations.key() });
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
  const topic = pushTopic.trim();
  const serviceAccount = pushServiceAccount.trim();
  const topicError = !checked
    ? undefined
    : topic === "" && serviceAccount !== ""
      ? t`Enter the topic, or clear the push service account.`
      : topic !== "" && !PUSH_TOPIC_PATTERN.test(topic)
        ? t`Enter a topic such as projects/my-project/topics/gmail.`
        : undefined;
  const serviceAccountError = !checked
    ? undefined
    : serviceAccount === "" && topic !== ""
      ? t`Enter the push service account, or clear the topic.`
      : serviceAccount !== "" &&
          !PUSH_SERVICE_ACCOUNT_PATTERN.test(serviceAccount)
        ? t`Enter a service account such as name@my-project.iam.gserviceaccount.com.`
        : undefined;
  const pushInvalid =
    (topic === "") !== (serviceAccount === "") ||
    (topic !== "" && !PUSH_TOPIC_PATTERN.test(topic)) ||
    (serviceAccount !== "" &&
      !PUSH_SERVICE_ACCOUNT_PATTERN.test(serviceAccount));
  const error = save.isError
    ? problem !== undefined
      ? problem.field === "clientSecret"
        ? undefined
        : problem.message
      : t`The Google app could not be saved. Try again.`
    : undefined;
  const reconnects =
    app !== undefined && clientId.trim() !== app.clientId
      ? app.connections.length
      : 0;
  return (
    <FormDialog
      title={app === undefined ? t`New Google app` : t`Edit ${appName}`}
      submitLabel={<Trans>Save app</Trans>}
      isPending={save.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        setChecked(true);
        if (
          name.trim() === "" ||
          clientId.trim() === "" ||
          (app === undefined && clientSecret.trim() === "") ||
          pushInvalid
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
          scopes: scopes.join(" "),
          clientAuth: "header" as const,
          pkce: true,
          extraParameters: [],
          identity: "id_token" as const,
          identityIdField: "sub",
          identityLabelField: "email",
          tokensExpire: true,
          pushTopic: topic === "" ? null : topic,
          pushServiceAccount: serviceAccount === "" ? null : serviceAccount,
          ...(clientSecret.trim() === ""
            ? {}
            : { clientSecret: clientSecret.trim() }),
        };
        if (app === undefined) create.mutate({ provider: "google", ...fields });
        else update.mutate({ appId: app.id, ...fields });
      }}
    >
      <div id={formId} className="contents">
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
            <Trans>
              Add it under Authorized redirect URIs of a Web application OAuth
              client in Google Cloud Console.
            </Trans>
          }
        />
        <TextField
          required
          label={t`Client ID`}
          value={clientId}
          error={clientIdError}
          inputClassName="font-mono"
          hint={
            reconnects > 0
              ? t`A new client ID sets its account connections to Reconnect required.`
              : undefined
          }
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
              ? t`Saved. Enter a new value to replace it. A new secret keeps account connections.`
              : undefined
          }
          onChange={(event) => {
            setClientSecret(event.target.value);
          }}
        />
        <Field className="min-w-0 gap-1.5">
          <FieldLabel htmlFor={permissionsId}>
            <Trans>Permissions</Trans>
          </FieldLabel>
          <MultiSelect
            id={permissionsId}
            variant="field"
            label={t`Permissions`}
            placeholder={t`Search scopes`}
            searchPlaceholder={t`Search by product, action or URL`}
            options={options}
            value={scopes}
            aria-invalid={problem?.field === "scopes" ? true : undefined}
            onValueChange={(next) => {
              setScopes(next);
              save.reset();
            }}
          />
          <ChosenScopes
            value={scopes}
            onRemove={(scope) => {
              setScopes(scopes.filter((item) => item !== scope));
            }}
          />
          {problem?.field === "scopes" ? (
            <FieldError>{problem.message}</FieldError>
          ) : null}
        </Field>
        <GmailPushFields
          push={app?.push}
          topic={pushTopic}
          serviceAccount={pushServiceAccount}
          topicError={topicError}
          serviceAccountError={serviceAccountError}
          onTopicChange={setPushTopic}
          onServiceAccountChange={setPushServiceAccount}
        />
      </div>
    </FormDialog>
  );
}
