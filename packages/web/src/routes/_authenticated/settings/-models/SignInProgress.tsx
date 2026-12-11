import { Trans, useLingui } from "@lingui/react/macro";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  MODEL_CONNECTION_KINDS,
  MODEL_SUPPLIERS,
  type OAuthConnectionKind,
  type SignInFailureReason,
} from "@/definitions/modelConnection.defn";

import { kindLabel } from "./connectionLabels";
import { type SignInPromptEvent, SignInPrompt } from "./SignInPrompt";

export type DeviceCode = {
  userCode: string;
  verificationUri: string;
  expiresAt: number | null;
};

export type SignInState =
  | { step: "idle" }
  | {
      step: "running";
      flowId: string | undefined;
      authUrl: { url: string; instructions: string | null } | undefined;
      deviceCode: DeviceCode | undefined;
      prompt: SignInPromptEvent | undefined;
      answered: boolean;
      info:
        | { message: string; links: { url: string; label: string | null }[] }
        | undefined;
      progress: string | null;
    }
  | { step: "failed"; reason: SignInFailureReason; detail: string | null }
  | { step: "done" };

export function SignInProgress({
  kind,
  signIn,
  onAnswered,
}: {
  kind: OAuthConnectionKind;
  signIn: SignInState;
  onAnswered: (flowId: string, promptId: string) => void;
}) {
  if (signIn.step === "idle") return null;
  if (signIn.step === "done") {
    return (
      <p role="status" className="text-sm">
        <Trans>Signed in. Test the connection to check that it answers.</Trans>
      </p>
    );
  }
  if (signIn.step === "failed") {
    const detail = signIn.detail;
    return (
      <div role="alert" className="space-y-1 text-sm text-destructive">
        <p>
          <FailureText kind={kind} reason={signIn.reason} />
        </p>
        {detail === null ? null : (
          <p className="break-words text-muted-foreground">{detail}</p>
        )}
      </div>
    );
  }

  const brand = MODEL_SUPPLIERS[MODEL_CONNECTION_KINDS[kind].supplier].brand;
  const { authUrl, deviceCode, prompt, info, flowId } = signIn;
  const waiting =
    authUrl === undefined && deviceCode === undefined && prompt === undefined;

  return (
    <div className="space-y-4">
      {authUrl === undefined ? null : (
        <div className="space-y-2 text-sm">
          <a
            href={authUrl.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
          >
            <Trans>Open the {brand} sign-in page</Trans>
            <ExternalLinkIcon className="size-3.5" aria-hidden />
          </a>
          {kind === "anthropic" ? (
            <p>
              <Trans>
                Sign in, then copy the code that Anthropic shows and paste it
                here.
              </Trans>
            </p>
          ) : authUrl.instructions === null ? null : (
            <p className="break-words text-muted-foreground">
              {authUrl.instructions}
            </p>
          )}
        </div>
      )}
      {deviceCode === undefined ? null : (
        <DeviceCodeStep deviceCode={deviceCode} />
      )}
      {info === undefined ? null : (
        <div className="space-y-1 text-sm">
          <p className="break-words text-muted-foreground">{info.message}</p>
          {info.links.length === 0 ? null : (
            <ul className="space-y-1">
              {info.links.map((link) => (
                <li key={link.url}>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 break-all underline underline-offset-4"
                  >
                    {link.label ?? link.url}
                    <ExternalLinkIcon className="size-3.5" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {prompt === undefined || flowId === undefined ? null : (
        <SignInPrompt
          key={prompt.promptId}
          kind={kind}
          flowId={flowId}
          prompt={prompt}
          onAnswered={onAnswered}
        />
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {prompt !== undefined ? null : signIn.answered &&
          kind === "anthropic" ? (
          <Trans>Checking the code…</Trans>
        ) : signIn.progress !== null ? (
          <span className="break-words">{signIn.progress}</span>
        ) : deviceCode !== undefined ? (
          <Trans>Waiting for you to approve the sign-in…</Trans>
        ) : waiting ? (
          <Trans>Starting the sign-in…</Trans>
        ) : signIn.answered ? (
          <Trans>Continuing the sign-in…</Trans>
        ) : null}
      </p>
    </div>
  );
}

function DeviceCodeStep({ deviceCode }: { deviceCode: DeviceCode }) {
  const { i18n } = useLingui();
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const userCode = deviceCode.userCode;
  const expiresAt =
    deviceCode.expiresAt === null
      ? null
      : new Intl.DateTimeFormat(i18n.locale, { timeStyle: "short" }).format(
          deviceCode.expiresAt,
        );

  return (
    <div className="space-y-3 text-sm">
      <ol className="list-decimal space-y-2 ps-5">
        <li>
          <a
            href={deviceCode.verificationUri}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
          >
            <Trans>Open the verification page</Trans>
            <ExternalLinkIcon className="size-3.5" aria-hidden />
          </a>
          <span className="block break-all text-muted-foreground">
            {deviceCode.verificationUri}
          </span>
        </li>
        <li>
          <Trans>Enter this code there and approve the sign-in:</Trans>
        </li>
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <code className="rounded-md border px-3 py-1.5 font-mono text-lg tracking-widest break-all">
          {userCode}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void Promise.resolve()
              .then(() => navigator.clipboard.writeText(userCode))
              .then(
                () => {
                  setCopy("copied");
                },
                () => {
                  setCopy("failed");
                },
              );
          }}
        >
          <Trans>Copy code</Trans>
        </Button>
        <span role="status" className="text-muted-foreground">
          {copy === "copied" ? (
            <Trans>Code copied.</Trans>
          ) : copy === "failed" ? (
            <Trans>The code could not be copied. Select it and copy it.</Trans>
          ) : null}
        </span>
      </div>
      {expiresAt === null ? null : (
        <p className="text-muted-foreground">
          <Trans>The code expires at {expiresAt}.</Trans>
        </p>
      )}
    </div>
  );
}

function FailureText({
  kind,
  reason,
}: {
  kind: OAuthConnectionKind;
  reason: SignInFailureReason;
}) {
  const { i18n } = useLingui();
  const label = kindLabel(i18n, kind);
  switch (reason) {
    case "cancelled":
      return <Trans>The sign-in was cancelled or took too long.</Trans>;
    case "duplicateName":
      return (
        <Trans>Another connection has this name. Choose another name.</Trans>
      );
    case "tooMany":
      return (
        <Trans>
          The server has the most {label} connections it allows. Remove one
          first.
        </Trans>
      );
    case "notFound":
      return <Trans>The connection no longer exists.</Trans>;
    case "busy":
      return (
        <Trans>
          Another ChatGPT sign-in is using the callback port of the server. Wait
          until it ends, then sign in again.
        </Trans>
      );
    case "failed":
      return <Trans>The sign-in failed. Sign in again.</Trans>;
  }
}
