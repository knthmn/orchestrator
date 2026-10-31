import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon } from "lucide-react";
import { type Ref, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Input } from "@/components/ui/input";
import {
  CONNECTION_NAME_MAX_LENGTH,
  type ModelConnectionId,
  ModelConnectionName,
  SIGN_IN_TIMEOUT_MS,
  type SubscriptionSignInEvent,
} from "@/definitions/modelConnection.defn";
import { client, orpc } from "@/lib/orpc";

import { ClaudeCodeMissing } from "./ClaudeCodeMissing";
import { TestResult } from "./TestResult";

type SignInState =
  | { step: "idle" }
  | {
      step: "running";
      flowId: string | undefined;
      authUrl: string | undefined;
      codeRequested: boolean;
    }
  | {
      step: "failed";
      reason: Extract<SubscriptionSignInEvent, { type: "failed" }>["reason"];
      detail: string | null;
    }
  | { step: "done" };

export function SubscriptionDialog({
  connectionId,
  onClose,
}: {
  connectionId: ModelConnectionId | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [id, setId] = useState(connectionId);
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const connection = list.data?.connections.find((item) => item.id === id);

  const [name, setName] = useState(connection?.name ?? "");
  const [nameError, setNameError] = useState<string | undefined>();
  const [signIn, setSignIn] = useState<SignInState>({ step: "idle" });
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | undefined>();
  const abortRef = useRef<AbortController | undefined>(undefined);
  const nameId = useId();
  const nameErrorId = useId();
  const codeId = useId();
  const codeErrorId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );

  const refreshList = () =>
    queryClient.invalidateQueries({
      queryKey: orpc.modelConnections.list.queryKey(),
    });

  const rename = useMutation(
    orpc.modelConnections.rename.mutationOptions({
      onSuccess: (data) => {
        queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
        setNotice(t`Name saved.`);
      },
      onError: (error) => {
        document.getElementById(nameId)?.focus();
        setNameError(
          isDefinedError(error) && error.code === "DUPLICATE_NAME"
            ? t`Another connection is named ${name}. Choose another name.`
            : t`The name could not be saved. Try again.`,
        );
      },
    }),
  );

  const test = useMutation(orpc.modelConnections.test.mutationOptions());

  const answer = useMutation(
    orpc.modelConnections.answerSignIn.mutationOptions({
      onError: () => {
        setCodeError(t`The sign-in no longer waits for a code. Sign in again.`);
      },
    }),
  );

  function validName(): string | undefined {
    const parsed = ModelConnectionName.safeParse(name);
    if (parsed.success) {
      setNameError(undefined);
      return parsed.data;
    }
    const max = CONNECTION_NAME_MAX_LENGTH;
    nameInputRef.current?.focus();
    setNameError(
      name.trim() === ""
        ? t`Enter a name for the connection.`
        : t`Enter a name of at most ${max} characters.`,
    );
    return undefined;
  }

  async function startSignIn() {
    const input =
      id === undefined
        ? (() => {
            const checked = validName();
            return checked === undefined
              ? undefined
              : ({ mode: "create", name: checked } as const);
          })()
        : ({ mode: "replace", id } as const);
    if (input === undefined) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setCode("");
    setCodeError(undefined);
    setSignIn({
      step: "running",
      flowId: undefined,
      authUrl: undefined,
      codeRequested: false,
    });

    try {
      const events = await client.modelConnections.signIn(input, {
        signal: controller.signal,
      });
      for await (const event of events) {
        if (event.type === "done") {
          setId(event.id);
          setSignIn({ step: "done" });
          await refreshList();
          return;
        }
        if (event.type === "failed" && event.reason === "duplicateName") {
          setSignIn({ step: "idle" });
          setNameError(
            t`Another connection has this name. Choose another name.`,
          );
          nameInputRef.current?.focus();
          return;
        }
        if (event.type === "failed") {
          setSignIn({
            step: "failed",
            reason: event.reason,
            detail: event.detail,
          });
          return;
        }
        setSignIn((current) => {
          if (current.step !== "running") return current;
          switch (event.type) {
            case "started":
              return { ...current, flowId: event.flowId };
            case "authUrl":
              return { ...current, authUrl: event.url };
            case "codeRequested":
              return { ...current, codeRequested: true };
            case "progress":
              return { ...current, codeRequested: false };
          }
        });
      }
    } catch {
      if (!controller.signal.aborted) {
        setSignIn({ step: "failed", reason: "failed", detail: null });
      }
    }
  }

  function submitCode() {
    if (signIn.step !== "running" || signIn.flowId === undefined) return;
    if (answer.isPending) return;
    if (code.trim() === "") {
      setCodeError(t`Enter the code that Anthropic shows.`);
      codeInputRef.current?.focus();
      return;
    }
    setCodeError(undefined);
    answer.mutate({ flowId: signIn.flowId, code });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (
          signIn.step === "running" &&
          !window.confirm(t`Cancel the sign-in?`)
        ) {
          return;
        }
        onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {id === undefined ? (
              <Trans>Connect an Anthropic subscription</Trans>
            ) : (
              <Trans>Anthropic subscription</Trans>
            )}
          </DialogTitle>
          <DialogDescription>
            <Trans>
              Sign in with a Claude Pro or Max account. Agents then use this
              account when a tier picks this connection.
            </Trans>
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6">
          {list.data?.claudeCode.found === false ? <ClaudeCodeMissing /> : null}
          <Field data-invalid={nameError !== undefined}>
            <FieldLabel htmlFor={nameId}>
              <Trans>Name</Trans>
            </FieldLabel>
            <div className="flex gap-2">
              <Input
                ref={nameInputRef}
                id={nameId}
                value={name}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={nameError !== undefined}
                aria-describedby={
                  nameError === undefined ? undefined : nameErrorId
                }
                onChange={(event) => {
                  setName(event.target.value);
                  setNotice("");
                }}
              />
              {id === undefined ? null : (
                <Button
                  variant="outline"
                  isPending={rename.isPending}
                  onClick={() => {
                    const checked = validName();
                    if (checked !== undefined) {
                      rename.mutate({ id, name: checked });
                    }
                  }}
                >
                  <Trans>Save name</Trans>
                </Button>
              )}
            </div>
            {nameError === undefined ? null : (
              <FieldError id={nameErrorId}>{nameError}</FieldError>
            )}
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          </Field>

          <SignInSteps
            signIn={signIn}
            code={code}
            codeId={codeId}
            codeError={codeError}
            codeErrorId={codeErrorId}
            codeInputRef={codeInputRef}
            answerPending={answer.isPending}
            onCodeChange={setCode}
            onSubmitCode={submitCode}
          />

          {id === undefined ? null : <TestResult result={test.data} />}
        </div>

        <DialogFooter>
          {id === undefined ? null : (
            <Button
              variant="outline"
              isPending={test.isPending}
              onClick={() => {
                test.mutate({ id });
              }}
            >
              <Trans>Test connection</Trans>
            </Button>
          )}
          <Button
            isPending={signIn.step === "running"}
            onClick={() => {
              void startSignIn();
            }}
          >
            {id === undefined ? (
              <Trans>Sign in</Trans>
            ) : (
              <Trans>Sign in again</Trans>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SignInSteps({
  signIn,
  code,
  codeId,
  codeError,
  codeErrorId,
  codeInputRef,
  answerPending,
  onCodeChange,
  onSubmitCode,
}: {
  signIn: SignInState;
  code: string;
  codeId: string;
  codeError: string | undefined;
  codeErrorId: string;
  codeInputRef: Ref<HTMLInputElement>;
  answerPending: boolean;
  onCodeChange: (code: string) => void;
  onSubmitCode: () => void;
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
          <FailureText reason={signIn.reason} />
        </p>
        {detail === null ? null : (
          <p className="break-words text-muted-foreground">{detail}</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {signIn.authUrl === undefined ? (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Starting the sign-in…</Trans>
        </p>
      ) : (
        <ol className="list-decimal space-y-2 ps-5 text-sm">
          <li>
            <a
              href={signIn.authUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
            >
              <Trans>Open the Anthropic sign-in page</Trans>
              <ExternalLinkIcon className="size-3.5" aria-hidden />
            </a>
          </li>
          <li>
            <Trans>
              Sign in, then copy the code that Anthropic shows and paste it
              here.
            </Trans>
          </li>
        </ol>
      )}
      {signIn.codeRequested ? (
        <Field data-invalid={codeError !== undefined}>
          <FieldLabel htmlFor={codeId}>
            <Trans>Code from Anthropic</Trans>
          </FieldLabel>
          <div className="flex gap-2">
            <Input
              ref={codeInputRef}
              id={codeId}
              value={code}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={codeError !== undefined}
              aria-describedby={
                codeError === undefined ? undefined : codeErrorId
              }
              onChange={(event) => {
                onCodeChange(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") onSubmitCode();
              }}
            />
            <Button
              variant="outline"
              isPending={answerPending}
              onClick={onSubmitCode}
            >
              <Trans>Submit code</Trans>
            </Button>
          </div>
          {codeError === undefined ? (
            <FieldDescription>
              <SignInTimeout />
            </FieldDescription>
          ) : (
            <FieldError id={codeErrorId}>{codeError}</FieldError>
          )}
        </Field>
      ) : signIn.authUrl === undefined ? null : (
        <p role="status" className="text-sm text-muted-foreground">
          <Trans>Checking the code…</Trans>
        </p>
      )}
    </div>
  );
}

function SignInTimeout() {
  const minutes = SIGN_IN_TIMEOUT_MS / 60_000;
  return <Trans>The sign-in stops after {minutes} minutes.</Trans>;
}

function FailureText({
  reason,
}: {
  reason: Extract<SignInState, { step: "failed" }>["reason"];
}) {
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
          The server has the most Anthropic connections it allows. Remove one
          first.
        </Trans>
      );
    case "notFound":
      return <Trans>The connection no longer exists.</Trans>;
    case "failed":
      return <Trans>The sign-in failed. Sign in again.</Trans>;
  }
}
