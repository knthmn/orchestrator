import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useId } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RelativeTime } from "@/components/ui/relative-time";
import { SearchableSelect } from "@/components/ui/searchable-select";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { orpc } from "@/lib/orpc";

import { Warning } from "./Notice";
import { FormRow, RowError } from "./Rows";
import type { SigningDraft, SigningMode } from "./signingDraft";

export function SigningFields({
  id,
  trigger,
  edited = trigger,
  value,
  onChange,
  error,
  isRequired = false,
}: {
  id: string;
  trigger: TriggerDto | undefined;
  edited?: TriggerDto | undefined;
  value: SigningDraft;
  onChange: (value: SigningDraft) => void;
  error?: string | undefined;
  isRequired?: boolean;
}) {
  const { t } = useLingui();
  const secrets = useQuery(orpc.secrets.list.queryOptions());
  const groupName = useId();
  const labelId = useId();
  const errorId = useId();
  const hasKey = trigger?.webhook?.signingState === "set";
  const isUnsigned = trigger?.webhook?.signingState === "unsigned";
  const chosen = secrets.data?.secrets.find(
    ({ key }) => key === value.sharedKey,
  );
  const declarer = chosen?.declaredBy?.name;
  const hasOtherAccess = chosen?.grants.some(
    ({ recipient }) =>
      recipient.id !== chosen.declaredBy?.id && recipient.id !== edited?.id,
  );
  const users = chosen?.triggerNames ?? [];
  const ownUse = users.indexOf(edited?.name ?? "");
  const otherUsers = users.filter((_, index) => index !== ownUse).join(", ");
  const focusChoice = () => {
    requestAnimationFrame(() => {
      document.getElementById(id)?.focus();
    });
  };
  const setMode = (mode: SigningMode) => {
    onChange({ ...value, mode });
  };
  const check = (
    <p className="text-xs text-muted-foreground">
      <Trans>
        The handler code must check the signature. The server does not enforce
        it.
      </Trans>
    </p>
  );
  if (value.mode === "keep") {
    const setAt = trigger?.privateSecrets.find(
      (secret) => secret.purpose === "signing",
    )?.setAt;
    const sharedKey = trigger?.webhook?.signingSecretKey ?? null;
    return (
      <FormRow label={<Trans>Signing key</Trans>} labelId={labelId}>
        <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            {isUnsigned ? (
              <Trans>No signing key</Trans>
            ) : (
              <Trans>Key set</Trans>
            )}
          </span>
          {setAt === undefined ? null : (
            <span className="text-xs text-muted-foreground">
              <Trans>
                Private, set <RelativeTime date={setAt} />
              </Trans>
            </span>
          )}
          {sharedKey === null ? null : (
            <span className="text-xs text-muted-foreground">
              <Trans>
                Shared secret <span className="font-mono">{sharedKey}</span>
              </Trans>
            </span>
          )}
          <Button
            id={id}
            variant="ghost"
            size="sm"
            className="-my-1.5 ms-auto -me-2.5"
            aria-label={t`Change signing key`}
            onClick={() => {
              setMode("generate");
              focusChoice();
            }}
          >
            <Trans>Change</Trans>
          </Button>
        </div>
        {isUnsigned ? null : check}
      </FormRow>
    );
  }
  const options: {
    mode: SigningMode;
    label: ReactNode;
    hint?: ReactNode;
    body?: ReactNode;
  }[] = [
    {
      mode: "generate",
      label: <Trans>Generate a key</Trans>,
      hint: (
        <Trans>
          Works only if the service lets you enter a key. You copy it after you
          save.
        </Trans>
      ),
    },
    {
      mode: "enter",
      label: <Trans>Enter the service&apos;s own key</Trans>,
      hint: <Trans>For services that give you a key</Trans>,
      body: (
        <Input
          id={id}
          type="password"
          aria-label={t`Key`}
          placeholder={t`Key`}
          autoComplete="new-password"
          className="h-9"
          aria-invalid={error === undefined ? undefined : true}
          aria-describedby={error === undefined ? undefined : errorId}
          value={value.value}
          onChange={(event) => {
            onChange({ ...value, value: event.target.value });
          }}
        />
      ),
    },
    ...(hasKey || isUnsigned
      ? []
      : [
          {
            mode: "later" as const,
            label: <Trans>Add it later</Trans>,
            hint: (
              <Trans>
                For services that give you a key only after they have the
                address. Requests are refused until then.
              </Trans>
            ),
          },
        ]),
    {
      mode: "shared",
      label: <Trans>Use a shared secret</Trans>,
      body: (
        <div className="space-y-2">
          <SearchableSelect
            id={id}
            required
            label={t`Shared secret`}
            placeholder={t`Choose a shared secret`}
            searchPlaceholder={t`Search secrets`}
            value={value.sharedKey}
            options={(secrets.data?.secrets ?? [])
              .map((secret) => ({ value: secret.key, label: secret.key }))
              .toSorted((a, b) => a.label.localeCompare(b.label))}
            aria-invalid={error === undefined ? undefined : true}
            aria-describedby={error === undefined ? undefined : errorId}
            onValueChange={(sharedKey) => {
              onChange({ ...value, sharedKey });
            }}
          />
          {declarer === undefined ? null : (
            <p className="text-xs text-muted-foreground">
              <Trans>
                {declarer} declared this secret. When you save, it loses its own
                access and can no longer change the value. Access through a
                scope stays.
              </Trans>
              {otherUsers === "" ? null : (
                <>
                  {" "}
                  <Trans>
                    Also used by {otherUsers}. Those that belong to {declarer}{" "}
                    may stop receiving it.
                  </Trans>
                </>
              )}
            </p>
          )}
          {hasOtherAccess === true ? (
            <Warning>
              <Trans>
                Agents, scopes or triggers that also have access to this secret
                can sign requests as the service.
              </Trans>
            </Warning>
          ) : null}
        </div>
      ),
    },
    ...(isRequired
      ? []
      : [{ mode: "none" as const, label: <Trans>No signing key</Trans> }]),
  ];
  return (
    <FormRow label={<Trans>Signing key</Trans>} labelId={labelId}>
      <div className="space-y-3 sm:pt-2">
        <div
          role="radiogroup"
          aria-labelledby={labelId}
          className="space-y-2.5"
        >
          {options.map((option) => {
            const isChosen = value.mode === option.mode;
            return (
              <div key={option.mode}>
                <label className="flex items-start gap-2.5">
                  <input
                    id={isChosen && option.body === undefined ? id : undefined}
                    type="radio"
                    name={groupName}
                    checked={isChosen}
                    className="mt-0.5 size-4 shrink-0 accent-primary"
                    onChange={() => {
                      setMode(option.mode);
                    }}
                  />
                  <span className="min-w-0">
                    {option.label}
                    {option.hint === undefined ? null : (
                      <span className="block text-muted-foreground">
                        {option.hint}
                      </span>
                    )}
                  </span>
                </label>
                {isChosen && option.body !== undefined ? (
                  <div className="ps-6.5 pt-3">
                    {option.body}
                    <RowError id={errorId}>{error}</RowError>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {value.mode === "none" ? (
          <Warning>
            <Trans>
              Anyone with the address can run this handler with its secrets.
            </Trans>
          </Warning>
        ) : (
          check
        )}
        {hasKey || isUnsigned ? (
          <Button
            variant="ghost"
            size="sm"
            className="-ms-2.5"
            onClick={() => {
              onChange({ mode: "keep", value: "", sharedKey: null });
              focusChoice();
            }}
          >
            {isUnsigned ? (
              <Trans>Keep it unsigned</Trans>
            ) : (
              <Trans>Keep the current key</Trans>
            )}
          </Button>
        ) : null}
      </div>
    </FormRow>
  );
}
