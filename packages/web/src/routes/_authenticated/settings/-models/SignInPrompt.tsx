import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  type OAuthConnectionKind,
  SIGN_IN_TIMEOUT_MS,
  signInRedirectSchema,
  type SubscriptionSignInEvent,
} from "@/definitions/modelConnection.defn";
import { orpc } from "@/lib/orpc";

export type SignInPromptEvent = Extract<
  SubscriptionSignInEvent,
  { type: "prompt" }
>;

type PromptPurpose = "anthropicCode" | "chatGptRedirect" | "copilotDomain";

function purposeOf(
  kind: OAuthConnectionKind,
  prompt: SignInPromptEvent,
): PromptPurpose | undefined {
  if (kind === "anthropic" && prompt.promptType === "manualCode") {
    return "anthropicCode";
  }
  if (
    signInRedirectSchema(kind) !== undefined &&
    prompt.promptType === "manualCode"
  ) {
    return "chatGptRedirect";
  }
  if (kind === "github-copilot" && prompt.promptType === "text") {
    return "copilotDomain";
  }
  return undefined;
}

export function SignInPrompt({
  kind,
  flowId,
  prompt,
  onAnswered,
}: {
  kind: OAuthConnectionKind;
  flowId: string;
  prompt: SignInPromptEvent;
  onAnswered: (flowId: string, promptId: string) => void;
}) {
  const { t } = useLingui();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | undefined>();
  const inputId = useId();
  const descriptionId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const purpose = purposeOf(kind, prompt);

  const emptyMessage =
    prompt.promptType === "select"
      ? t`Choose an option.`
      : purpose === "anthropicCode"
        ? t`Enter the code that Anthropic shows.`
        : purpose === "chatGptRedirect"
          ? t`Enter the address from the address bar of the browser.`
          : t`Enter an answer.`;

  const redirectError =
    kind === "openai-codex"
      ? t`Paste the full redirect URL starting with http://localhost:1455/auth/callback, including code and state.`
      : t`Paste the full redirect URL starting with http://127.0.0.1:1455/auth/callback, including code, state and client_id.`;
  const redirectAddress =
    kind === "openai-codex"
      ? "http://localhost:1455/"
      : "http://127.0.0.1:1455/";

  const answer = useMutation(
    orpc.modelConnections.answerSignIn.mutationOptions({
      onSuccess: () => {
        setValue("");
        onAnswered(flowId, prompt.promptId);
      },
      onError: (failure) => {
        document.getElementById(inputId)?.focus();
        setError(
          isDefinedError(failure) && failure.code === "SIGN_IN_ANSWER_INVALID"
            ? purpose === "chatGptRedirect"
              ? redirectError
              : emptyMessage
            : t`The sign-in no longer waits for this answer. Sign in again.`,
        );
      },
    }),
  );

  function submit() {
    if (answer.isPending) return;
    const trimmed = value.trim();
    if (trimmed === "" && !prompt.allowEmpty) {
      setError(emptyMessage);
      inputRef.current?.focus();
      return;
    }
    if (
      purpose === "chatGptRedirect" &&
      !signInRedirectSchema(kind)?.safeParse(trimmed).success
    ) {
      setError(redirectError);
      inputRef.current?.focus();
      return;
    }
    setError(undefined);
    answer.mutate({ flowId, promptId: prompt.promptId, value: trimmed });
  }

  const submitLabel =
    purpose === "anthropicCode" ? (
      <Trans>Submit code</Trans>
    ) : purpose === "chatGptRedirect" ? (
      <Trans>Submit</Trans>
    ) : (
      <Trans>Continue</Trans>
    );

  if (prompt.promptType === "select") {
    const options = prompt.options ?? [];
    return (
      <FieldSet data-invalid={error !== undefined}>
        <FieldLegend variant="label">
          <Trans>Choose an option</Trans>
        </FieldLegend>
        <FieldDescription className="break-words">
          {prompt.message}
        </FieldDescription>
        <div className="space-y-2">
          {options.map((option, index) => (
            <label key={option.id} className="flex items-start gap-2 text-sm">
              <input
                ref={index === 0 ? inputRef : undefined}
                id={index === 0 ? inputId : undefined}
                type="radio"
                name={inputId}
                value={option.id}
                checked={value === option.id}
                className="mt-1"
                aria-describedby={error === undefined ? undefined : errorId}
                onChange={() => {
                  setValue(option.id);
                }}
              />
              <span className="min-w-0">
                <span className="break-words">{option.label}</span>
                {option.description === null ? null : (
                  <span className="block break-words text-muted-foreground">
                    {option.description}
                  </span>
                )}
              </span>
            </label>
          ))}
        </div>
        {error === undefined ? null : (
          <FieldError id={errorId}>{error}</FieldError>
        )}
        <div>
          <Button
            variant="outline"
            isPending={answer.isPending}
            onClick={submit}
          >
            {submitLabel}
          </Button>
        </div>
      </FieldSet>
    );
  }

  const describedBy =
    [descriptionId, error === undefined ? null : errorId]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <Field data-invalid={error !== undefined}>
      <FieldLabel htmlFor={inputId}>
        {purpose === "anthropicCode" ? (
          <Trans>Code from Anthropic</Trans>
        ) : purpose === "chatGptRedirect" ? (
          <Trans>Redirect URL</Trans>
        ) : purpose === "copilotDomain" ? (
          <Trans>GitHub Enterprise domain (optional)</Trans>
        ) : prompt.promptType === "secret" ? (
          <Trans>Secret</Trans>
        ) : prompt.promptType === "manualCode" ? (
          <Trans>Code</Trans>
        ) : (
          <Trans>Answer</Trans>
        )}
      </FieldLabel>
      <div className="flex gap-2">
        <Input
          ref={inputRef}
          id={inputId}
          value={value}
          type={prompt.promptType === "secret" ? "password" : "text"}
          inputMode={purpose === "chatGptRedirect" ? "url" : undefined}
          placeholder={prompt.placeholder ?? undefined}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== undefined}
          aria-describedby={describedBy}
          onChange={(event) => {
            setValue(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit();
          }}
        />
        <Button variant="outline" isPending={answer.isPending} onClick={submit}>
          {submitLabel}
        </Button>
      </div>
      {error === undefined ? null : (
        <FieldError id={errorId}>{error}</FieldError>
      )}
      <FieldDescription id={descriptionId} className="break-words">
        {purpose === "anthropicCode" ? (
          <SignInTimeoutText />
        ) : purpose === "chatGptRedirect" ? (
          <Trans>
            After you sign in, the browser goes to an address that starts with
            {redirectAddress}. If that page does not load, copy the full address
            from the address bar and paste it here.
          </Trans>
        ) : purpose === "copilotDomain" ? (
          <Trans>Leave this empty to sign in on github.com.</Trans>
        ) : (
          prompt.message
        )}
      </FieldDescription>
    </Field>
  );
}

export function SignInTimeoutText() {
  const minutes = SIGN_IN_TIMEOUT_MS / 60_000;
  return <Trans>The sign-in stops after {minutes} minutes.</Trans>;
}
