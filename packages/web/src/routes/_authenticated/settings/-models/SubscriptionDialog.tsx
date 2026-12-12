import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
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
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  CONNECTION_NAME_MAX_LENGTH,
  MODEL_CONNECTION_KINDS,
  type ModelConnectionAuthMethod,
  type ModelConnectionId,
  ModelConnectionName,
  ModelConnectionCapacityWeight,
  type OAuthConnectionKind,
  ProviderKey,
  type SubscriptionSignInEvent,
} from "@/definitions/modelConnection.defn";
import { client, orpc } from "@/lib/orpc";

import { ClaudeCodeMissing } from "./ClaudeCodeMissing";
import { kindLabel } from "./connectionLabels";
import { ProviderKeyDescription } from "./ProviderKeyDescription";
import { type SignInState, SignInProgress } from "./SignInProgress";
import { TestResult } from "./TestResult";

type RunningState = Extract<SignInState, { step: "running" }>;

function applyEvent(
  current: RunningState,
  event: Exclude<SubscriptionSignInEvent, { type: "done" | "failed" }>,
  now: number,
): RunningState {
  switch (event.type) {
    case "started":
      return { ...current, flowId: event.flowId };
    case "authUrl":
      return {
        ...current,
        authUrl: { url: event.url, instructions: event.instructions },
      };
    case "deviceCode":
      return {
        ...current,
        deviceCode: {
          userCode: event.userCode,
          verificationUri: event.verificationUri,
          expiresAt:
            event.expiresInSeconds === null
              ? null
              : now + event.expiresInSeconds * 1000,
        },
        progress: null,
      };
    case "prompt":
      return {
        ...current,
        prompt: event,
        deviceCode: undefined,
        answered: false,
        progress: null,
      };
    case "promptClosed":
      return current.prompt?.promptId === event.promptId
        ? { ...current, prompt: undefined }
        : current;
    case "info":
      return {
        ...current,
        info: { message: event.message, links: event.links },
      };
    case "progress":
      return { ...current, progress: event.message, deviceCode: undefined };
  }
}

export function SubscriptionDialog({
  kind,
  connectionId,
  onClose,
}: {
  kind: OAuthConnectionKind;
  connectionId: ModelConnectionId | undefined;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const [id, setId] = useState(connectionId);
  const list = useQuery(orpc.modelConnections.list.queryOptions());
  const connection = list.data?.connections.find((item) => item.id === id);
  const info = MODEL_CONNECTION_KINDS[kind];
  const label = kindLabel(i18n, kind);
  const offersKey = info.authMethods.length > 1;

  const [name, setName] = useState(connection?.name ?? "");
  const [capacityWeight, setCapacityWeight] = useState(
    String(connection?.capacityWeight ?? 1),
  );
  const [capacityWeightError, setCapacityWeightError] = useState<
    string | undefined
  >();
  const capacityWeightId = useId();
  const capacityWeightDescriptionId = useId();
  const capacityWeightErrorId = useId();
  const [nameError, setNameError] = useState<string | undefined>();
  const [method, setMethod] = useState<ModelConnectionAuthMethod>(
    offersKey
      ? (connection?.credential ?? info.defaultAuthMethod)
      : info.defaultAuthMethod,
  );
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | undefined>();
  const [signIn, setSignIn] = useState<SignInState>({ step: "idle" });
  const abortRef = useRef<AbortController | undefined>(undefined);
  const expiryRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const nameId = useId();
  const nameErrorId = useId();
  const keyId = useId();
  const keyDescriptionId = useId();
  const keyErrorId = useId();
  const methodName = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);
  const keyStored = connection?.status === "keyStored";

  useEffect(
    () => () => {
      abortRef.current?.abort();
      clearTimeout(expiryRef.current);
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
        void queryClient.invalidateQueries({
          queryKey: orpc.modelPools.list.queryKey(),
        });
        onClose();
      },
      onError: (error) => {
        document.getElementById(nameId)?.focus();
        setNameError(
          isDefinedError(error) && error.code === "DUPLICATE_NAME"
            ? t`Another connection is named ${name}. Choose another name.`
            : t`The connection could not be saved. Try again.`,
        );
      },
    }),
  );

  const saveKey = useMutation(
    orpc.modelConnections.saveProviderKey.mutationOptions({
      onSuccess: (data) => {
        setKey("");
        queryClient.setQueryData(orpc.modelConnections.list.queryKey(), data);
        void queryClient.invalidateQueries({
          queryKey: orpc.modelPools.list.queryKey(),
        });
        onClose();
      },
      onError: (error) => {
        if (isDefinedError(error) && error.code === "DUPLICATE_NAME") {
          document.getElementById(nameId)?.focus();
          setNameError(
            t`Another connection has this name. Choose another name.`,
          );
          return;
        }
        document.getElementById(keyId)?.focus();
        setKeyError(
          isDefinedError(error) && error.code === "TOO_MANY_CONNECTIONS"
            ? t`The server has the most ${label} connections it allows. Remove one first.`
            : isDefinedError(error) && error.code === "CONNECTION_NOT_FOUND"
              ? t`The connection no longer exists.`
              : isDefinedError(error) && error.code === "KEY_TEST_FAILED"
                ? t`The new key did not pass the connection test. The existing credentials were kept.`
                : t`The key could not be saved. Try again.`,
        );
      },
    }),
  );

  const test = useMutation(orpc.modelConnections.test.mutationOptions());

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

  function validCapacityWeight(): number | undefined {
    const parsed = ModelConnectionCapacityWeight.safeParse(
      Number(capacityWeight),
    );
    if (parsed.success) {
      setCapacityWeightError(undefined);
      return parsed.data;
    }
    setCapacityWeightError(t`Enter a positive, finite capacity weight.`);
    document.getElementById(capacityWeightId)?.focus();
    return undefined;
  }

  function saveDetails() {
    if (id === undefined || rename.isPending) return;
    const checkedName = validName();
    const checkedWeight = validCapacityWeight();
    if (checkedName === undefined || checkedWeight === undefined) return;
    rename.mutate({ id, name: checkedName, capacityWeight: checkedWeight });
  }

  function submitKey() {
    if (saveKey.isPending) return;
    const checkedName = validName();
    if (checkedName === undefined) return;
    const checkedWeight = validCapacityWeight();
    if (checkedWeight === undefined) return;
    const trimmed = key.trim();
    if (trimmed === "" && !keyStored) {
      setKeyError(t`Enter the API key.`);
      keyInputRef.current?.focus();
      return;
    }
    if (trimmed !== "" && !ProviderKey.safeParse(trimmed).success) {
      setKeyError(t`Enter a shorter API key.`);
      keyInputRef.current?.focus();
      return;
    }
    setKeyError(undefined);
    if (kind !== "kimi-coding") return;
    saveKey.mutate({
      ...(id === undefined ? {} : { id }),
      kind,
      name: checkedName,
      capacityWeight: checkedWeight,
      ...(trimmed === "" ? {} : { key: trimmed }),
    });
  }

  function scheduleExpiry(expiresAt: number | null, userCode: string) {
    clearTimeout(expiryRef.current);
    if (expiresAt === null) return;
    expiryRef.current = setTimeout(() => {
      setSignIn((current) =>
        current.step === "running" && current.deviceCode?.userCode === userCode
          ? { ...current, deviceCode: undefined }
          : current,
      );
    }, expiresAt - Date.now());
  }

  async function startSignIn() {
    const checkedWeight = id === undefined ? validCapacityWeight() : undefined;
    if (id === undefined && checkedWeight === undefined) return;
    const input =
      id === undefined
        ? (() => {
            const checked = validName();
            return checked === undefined
              ? undefined
              : ({
                  mode: "create",
                  kind,
                  name: checked,
                  capacityWeight: checkedWeight,
                } as const);
          })()
        : ({ mode: "replace", id } as const);
    if (input === undefined) return;

    abortRef.current?.abort();
    clearTimeout(expiryRef.current);
    const controller = new AbortController();
    abortRef.current = controller;
    setSignIn({
      step: "running",
      flowId: undefined,
      authUrl: undefined,
      deviceCode: undefined,
      prompt: undefined,
      answered: false,
      info: undefined,
      progress: null,
    });

    try {
      const events = await client.modelConnections.signIn(input, {
        signal: controller.signal,
      });
      for await (const event of events) {
        if (controller.signal.aborted || abortRef.current !== controller) {
          return;
        }
        if (event.type === "done") {
          clearTimeout(expiryRef.current);
          setId(event.id);
          setSignIn({ step: "done" });
          await Promise.all([
            refreshList(),
            kind === "openai-codex"
              ? queryClient.invalidateQueries({
                  queryKey: orpc.modelConnections.quotas.queryKey(),
                })
              : undefined,
          ]);
          return;
        }
        if (event.type === "failed") {
          clearTimeout(expiryRef.current);
          if (event.reason === "duplicateName") {
            setSignIn({ step: "idle" });
            setNameError(
              t`Another connection has this name. Choose another name.`,
            );
            nameInputRef.current?.focus();
            return;
          }
          setSignIn({
            step: "failed",
            reason: event.reason,
            detail: event.detail,
          });
          return;
        }
        const now = Date.now();
        if (event.type === "deviceCode") {
          scheduleExpiry(
            event.expiresInSeconds === null
              ? null
              : now + event.expiresInSeconds * 1000,
            event.userCode,
          );
        }
        if (event.type === "prompt" || event.type === "progress") {
          clearTimeout(expiryRef.current);
        }
        setSignIn((current) =>
          current.step === "running"
            ? applyEvent(current, event, now)
            : current,
        );
      }
    } catch {
      if (!controller.signal.aborted && abortRef.current === controller) {
        clearTimeout(expiryRef.current);
        setSignIn({ step: "failed", reason: "failed", detail: null });
      }
    }
  }

  function close() {
    if (signIn.step === "running" && !window.confirm(t`Cancel the sign-in?`))
      return;
    if (
      (name !== (connection?.name ?? "") ||
        capacityWeight !== String(connection?.capacityWeight ?? 1)) &&
      !window.confirm(t`Discard your changes to this connection?`)
    )
      return;
    onClose();
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        close();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {id === undefined ? <Trans>Connect {label}</Trans> : label}
          </DialogTitle>
          <DialogDescription>
            <SubscriptionDescription kind={kind} />
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-6">
          {info.requiresClaudeCode && list.data?.claudeCode.found === false ? (
            <ClaudeCodeMissing />
          ) : null}
          <div className="space-y-4">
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
                  }}
                />
              </div>
              {nameError === undefined ? null : (
                <FieldError id={nameErrorId}>{nameError}</FieldError>
              )}
            </Field>

            <Field data-invalid={capacityWeightError !== undefined}>
              <FieldLabel htmlFor={capacityWeightId}>
                <Trans>Capacity weight</Trans>
              </FieldLabel>
              <Input
                id={capacityWeightId}
                type="number"
                step="any"
                inputMode="decimal"
                value={capacityWeight}
                aria-invalid={capacityWeightError !== undefined}
                aria-describedby={[
                  capacityWeightDescriptionId,
                  capacityWeightError === undefined
                    ? null
                    : capacityWeightErrorId,
                ]
                  .filter(Boolean)
                  .join(" ")}
                onChange={(event) => {
                  setCapacityWeight(event.target.value);
                }}
              />
              <FieldDescription id={capacityWeightDescriptionId}>
                <Trans>
                  Relative capacity. A weight of 5 handles about five times the
                  active-agent load of a weight of 1.
                </Trans>
              </FieldDescription>
              {capacityWeightError === undefined ? null : (
                <FieldError id={capacityWeightErrorId}>
                  {capacityWeightError}
                </FieldError>
              )}
            </Field>
          </div>
          <div className="space-y-4 border-t pt-4">
            {offersKey ? (
              <FieldSet>
                <FieldLegend variant="label">
                  <Trans>Authentication</Trans>
                </FieldLegend>
                <div className="space-y-2">
                  <MethodOption
                    name={methodName}
                    value="oauth"
                    checked={method === "oauth"}
                    disabled={signIn.step === "running"}
                    onSelect={setMethod}
                  >
                    <Trans>Sign in with Kimi</Trans>
                  </MethodOption>
                  <MethodOption
                    name={methodName}
                    value="apiKey"
                    checked={method === "apiKey"}
                    disabled={signIn.step === "running"}
                    onSelect={setMethod}
                  >
                    <Trans>Enter a coding-plan API key</Trans>
                  </MethodOption>
                </div>
              </FieldSet>
            ) : null}

            {method === "apiKey" && kind === "kimi-coding" ? (
              <Field data-invalid={keyError !== undefined}>
                <FieldLabel htmlFor={keyId}>
                  <Trans>API key</Trans>
                </FieldLabel>
                <Input
                  ref={keyInputRef}
                  id={keyId}
                  type="password"
                  value={key}
                  autoComplete="new-password"
                  spellCheck={false}
                  aria-invalid={keyError !== undefined}
                  aria-describedby={
                    [
                      keyDescriptionId,
                      keyError === undefined ? null : keyErrorId,
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                  onChange={(event) => {
                    setKey(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") submitKey();
                  }}
                />
                {keyError === undefined ? null : (
                  <FieldError id={keyErrorId}>{keyError}</FieldError>
                )}
                <FieldDescription id={keyDescriptionId}>
                  {keyStored ? (
                    <Trans>A key is stored. Leave this empty to keep it.</Trans>
                  ) : (
                    <ProviderKeyDescription kind={kind} />
                  )}
                  {id === undefined ? null : (
                    <span className="block">
                      <Trans>
                        A replacement key is tested before it is saved. This can
                        use plan quota.
                      </Trans>
                    </span>
                  )}
                </FieldDescription>
              </Field>
            ) : (
              <SignInProgress
                kind={kind}
                signIn={signIn}
                onAnswered={(flowId, promptId) => {
                  setSignIn((current) =>
                    current.step === "running" &&
                    current.flowId === flowId &&
                    (current.prompt === undefined ||
                      current.prompt.promptId === promptId)
                      ? { ...current, prompt: undefined, answered: true }
                      : current,
                  );
                }}
              />
            )}

            {id !== undefined && method === "oauth" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
                <p className="text-sm text-muted-foreground">
                  {connection?.status === "signedIn" ? (
                    <Trans>Signed in</Trans>
                  ) : (
                    <Trans>Sign-in required</Trans>
                  )}
                </p>
                <Button
                  variant="ghost"
                  isPending={signIn.step === "running"}
                  onClick={() => {
                    void startSignIn();
                  }}
                >
                  <Trans>Sign in again</Trans>
                </Button>
              </div>
            ) : null}
            {id === undefined ? null : (
              <Button
                variant="ghost"
                isPending={test.isPending}
                onClick={() => {
                  test.mutate({ id });
                }}
              >
                <Trans>Test connection</Trans>
              </Button>
            )}
            {id === undefined ? null : <TestResult result={test.data} />}
          </div>
        </DialogBody>

        <DialogFooter>
          <Button variant="outline" onClick={close}>
            <Trans>Cancel</Trans>
          </Button>
          {method === "apiKey" ? (
            <Button isPending={saveKey.isPending} onClick={submitKey}>
              <Trans>Save connection</Trans>
            </Button>
          ) : id === undefined ? (
            <Button
              variant="default"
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
          ) : null}
          {id !== undefined && method === "oauth" ? (
            <Button isPending={rename.isPending} onClick={saveDetails}>
              <Trans>Save</Trans>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MethodOption({
  name,
  value,
  checked,
  disabled,
  onSelect,
  children,
}: {
  name: string;
  value: ModelConnectionAuthMethod;
  checked: boolean;
  disabled: boolean;
  onSelect: (value: ModelConnectionAuthMethod) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        className="size-4"
        onChange={() => {
          onSelect(value);
        }}
      />
      {children}
    </label>
  );
}

function SubscriptionDescription({ kind }: { kind: OAuthConnectionKind }) {
  switch (kind) {
    case "anthropic":
      return (
        <Trans>
          Sign in with a Claude Pro or Max account. Agents then use this account
          when a model pool picks this connection.
        </Trans>
      );
    case "openai":
      return (
        <Trans>
          Sign in with a ChatGPT Plus or Pro account. Agents then use this
          account when a model pool picks this connection.
        </Trans>
      );
    case "openai-codex":
      return (
        <Trans>Sign in with ChatGPT Plus or Pro to use Codex models.</Trans>
      );
    case "github-copilot":
      return (
        <Trans>
          Sign in with a GitHub account that has a Copilot plan. Agents then use
          this account when a model pool picks this connection.
        </Trans>
      );
    case "kimi-coding":
      return (
        <Trans>
          Sign in with your Kimi Code account, or enter an API key of your
          coding plan. Agents then use this account when a model pool picks this
          connection.
        </Trans>
      );
  }
}
