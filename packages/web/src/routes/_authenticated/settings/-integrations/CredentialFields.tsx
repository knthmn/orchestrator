import { Trans, useLingui } from "@lingui/react/macro";
import { type ChangeEvent, useId, useState } from "react";

import { TextField } from "@/components/page/TextField";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldLabel } from "@/components/ui/field";

export type AuthMode = "github_app" | "token";

function fieldValue(form: HTMLFormElement, name: string) {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement ? field.value.trim() : "";
}

export function credentialsFromForm(form: HTMLFormElement) {
  const appId = fieldValue(form, "appId");
  const installationId = fieldValue(form, "installationId");
  const privateKey = fieldValue(form, "privateKey").replaceAll("\\n", "\n");
  const credentialValue =
    appId && installationId && privateKey
      ? JSON.stringify({ appId, installationId, privateKey })
      : fieldValue(form, "token");
  const signingSecretValue = fieldValue(form, "signingSecret");
  return {
    ...(credentialValue ? { credentialValue } : {}),
    ...(signingSecretValue ? { signingSecretValue } : {}),
  };
}

export function CredentialFields({
  kind,
  mode,
  replace,
  remove,
  onRemoveChange,
  signingSet,
  signing,
  modeChanged,
}: {
  kind: string;
  mode: AuthMode;
  replace: boolean;
  remove: boolean;
  onRemoveChange: (remove: boolean) => void;
  signingSet: boolean;
  signing: boolean;
  modeChanged: boolean;
}) {
  const { t } = useLingui();
  const removeId = useId();
  const removeHintId = useId();
  const [hasAppPart, setHasAppPart] = useState(false);
  const onAppChange = (event: ChangeEvent<HTMLInputElement>) => {
    const form = event.currentTarget.form;
    setHasAppPart(
      form !== null &&
        ["appId", "installationId", "privateKey"].some(
          (key) => fieldValue(form, key) !== "",
        ),
    );
  };
  const replacing = t`Leave blank to keep the current value`;
  const secretProps = {
    autoComplete: "new-password",
    spellCheck: false,
    autoCapitalize: "none",
  };
  return (
    <>
      {replace && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Checkbox
              id={removeId}
              aria-describedby={remove ? removeHintId : undefined}
              checked={remove}
              onCheckedChange={(checked) => {
                setHasAppPart(false);
                onRemoveChange(checked);
              }}
            />
            <FieldLabel htmlFor={removeId}>
              <Trans>Remove stored credential</Trans>
            </FieldLabel>
          </div>
          {remove && (
            <p id={removeHintId} className="text-xs text-muted-foreground">
              <Trans>
                Saving removes the credential from this connection. It does not
                revoke it at the service.
              </Trans>
            </p>
          )}
        </div>
      )}
      {remove ? null : kind === "github" && mode === "github_app" ? (
        <>
          {replace && (
            <p className="text-xs text-muted-foreground">
              <Trans>
                Leave all three fields blank to keep the current app credential.
              </Trans>
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <TextField
              className="gap-1.5"
              label={t`App ID`}
              name="appId"
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              required={modeChanged || hasAppPart}
              onChange={onAppChange}
              autoComplete="off"
              placeholder={t`Enter ID`}
            />
            <TextField
              className="gap-1.5"
              label={t`Installation ID`}
              name="installationId"
              inputMode="numeric"
              pattern="[1-9][0-9]*"
              required={modeChanged || hasAppPart}
              onChange={onAppChange}
              autoComplete="off"
              placeholder={t`Enter ID`}
            />
          </div>
          <TextField
            className="gap-1.5"
            label={t`App private key`}
            name="privateKey"
            type="password"
            pattern=".*\S.*"
            required={modeChanged || hasAppPart}
            {...secretProps}
            onChange={onAppChange}
            onPaste={(event) => {
              const text = event.clipboardData.getData("text");
              if (!/[\r\n]/.test(text)) return;
              event.preventDefault();
              const field = event.currentTarget;
              field.setRangeText(
                text.trim().replaceAll(/\r?\n/g, "\\n"),
                field.selectionStart ?? 0,
                field.selectionEnd ?? field.value.length,
                "end",
              );
              setHasAppPart(true);
            }}
            placeholder={t`Paste private key`}
          />
        </>
      ) : (
        <TextField
          className="gap-1.5"
          label={
            kind === "github"
              ? t`Personal access token`
              : kind === "notion"
                ? t`Internal connection token`
                : kind === "gitlab"
                  ? t`Access token`
                  : kind === "plane"
                    ? t`Personal access token`
                    : t`Credential`
          }
          hint={
            kind === "github"
              ? t`Use a fine-grained or classic token with an expiry.`
              : kind === "notion"
                ? t`Access follows the capabilities and pages shared in Notion.`
                : kind === "gitlab"
                  ? t`Use a project, group or personal token of the GitLab instance with the api scope and an expiry.`
                  : kind === "plane"
                    ? t`Create it as a dedicated Plane member. Agent actions appear as that member.`
                    : undefined
          }
          type="password"
          pattern=".*\S.*"
          required={modeChanged}
          maxLength={32768}
          name="token"
          {...secretProps}
          placeholder={replace ? replacing : t`Enter token`}
        />
      )}
      {kind === "notion" ? (
        <div className="space-y-1 border-t pt-3">
          <p className="text-sm">
            <Trans>Webhook verification</Trans>
          </p>
          <p className="text-xs text-muted-foreground">
            <Trans>
              After creation, register the webhook in Notion and verify the
              subscription.
            </Trans>
          </p>
        </div>
      ) : (
        signing && (
          <TextField
            className="gap-1.5"
            label={t`Webhook signing secret`}
            type="password"
            name="signingSecret"
            maxLength={8192}
            {...secretProps}
            placeholder={signingSet ? replacing : t`Enter signing secret`}
          />
        )
      )}
    </>
  );
}
