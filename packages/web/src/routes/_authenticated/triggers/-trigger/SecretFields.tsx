import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import { useId } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { RelativeTime } from "@/components/ui/relative-time";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { orpc } from "@/lib/orpc";

import { ProposedSecretField } from "./ProposedSecretField";
import { FormRow, RowError } from "./Rows";
import type { SecretDraft } from "./secretDraft";

export function secretFieldId(formId: string, secretId: string): string {
  return `${formId}-secret-${secretId}`;
}

function focusSoon(id: string) {
  requestAnimationFrame(() => {
    document.getElementById(id)?.focus();
  });
}

export function SecretFields({
  id,
  formId,
  secrets,
  onChange,
  signingKey,
  error,
}: {
  id: string;
  formId: string;
  secrets: SecretDraft[];
  onChange: (secrets: SecretDraft[]) => void;
  signingKey: string | null;
  error?: { id: string | undefined; text: string } | undefined;
}) {
  const { t } = useLingui();
  const all = useQuery(orpc.secrets.list.queryOptions());
  const errorId = useId();
  const used = new Set(
    secrets.flatMap((secret) =>
      "removed" in secret && secret.removed ? [] : (secret.name ?? []),
    ),
  );
  const available = (all.data?.secrets ?? [])
    .map((secret) => secret.key)
    .filter((key) => key !== signingKey)
    .toSorted((a, b) => a.localeCompare(b));
  const isSigningKeyListed = secrets.some(
    (secret) =>
      secret.type === "shared" && !secret.removed && secret.name === signingKey,
  );
  const isAtProposed = secrets.some(
    (secret) => secret.type === "proposed" && secret.id === error?.id,
  );
  const replace = (next: SecretDraft) => {
    onChange(secrets.map((secret) => (secret.id === next.id ? next : secret)));
  };
  const drop = (secretId: string) => {
    onChange(secrets.filter((secret) => secret.id !== secretId));
    focusSoon(id);
  };
  const add = (secret: SecretDraft) => {
    onChange([...secrets, secret]);
    setTimeout(() => {
      document.getElementById(secretFieldId(formId, secret.id))?.focus();
    }, 50);
  };
  return (
    <FormRow
      label={<Trans>Secrets</Trans>}
      isText={
        secrets[0] !== undefined &&
        ["private", "shared", "unconfirmed", "proposed"].includes(
          secrets[0].type,
        )
      }
    >
      {secrets.length === 0 ? null : (
        <ul className="mb-2 divide-y [&>li:first-child]:pt-0">
          {secrets.map((secret) => (
            <SecretRow
              key={secret.id}
              fieldId={secretFieldId(formId, secret.id)}
              secret={secret}
              options={available.filter(
                (key) => key === secret.name || !used.has(key),
              )}
              describedBy={error?.id === secret.id ? errorId : undefined}
              error={error?.text}
              onChange={replace}
              onDrop={() => {
                drop(secret.id);
              }}
            />
          ))}
        </ul>
      )}
      {isSigningKeyListed ? (
        <p className="mb-2 text-xs text-muted-foreground">
          <Trans>
            {signingKey} is also the signing key, which the handler reads as
            trigger.signingSecret. Remove it here before you change the secrets
            or the signing key.
          </Trans>
        </p>
      ) : null}
      <RowError id={errorId}>{isAtProposed ? undefined : error?.text}</RowError>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 first:mt-0">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                id={id}
                variant="outline"
                aria-describedby={
                  error !== undefined && error.id === undefined
                    ? errorId
                    : undefined
                }
              />
            }
          >
            <PlusIcon aria-hidden />
            <Trans>Add secret</Trans>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-56">
            <DropdownMenuItem
              onClick={() => {
                add({
                  type: "new-private",
                  id: crypto.randomUUID(),
                  name: "",
                  value: "",
                });
              }}
            >
              <Trans>New private secret</Trans>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={available.every((key) => used.has(key))}
              onClick={() => {
                add({
                  type: "new-shared",
                  id: crypto.randomUUID(),
                  name: null,
                });
              }}
            >
              <Trans>Use a shared secret</Trans>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <InfoHint label={t`Secrets`}>
          <Trans>
            The handler reads a secret as trigger.secrets.NAME. A private secret
            belongs to this trigger only. Shared secrets are managed in
            Settings.
          </Trans>
        </InfoHint>
      </div>
    </FormRow>
  );
}

function SecretRow({
  fieldId,
  secret,
  options,
  describedBy,
  error,
  onChange,
  onDrop,
}: {
  fieldId: string;
  secret: SecretDraft;
  options: string[];
  describedBy: string | undefined;
  error: string | undefined;
  onChange: (secret: SecretDraft) => void;
  onDrop: () => void;
}) {
  const { t } = useLingui();
  const invalid = {
    "aria-invalid": describedBy === undefined ? undefined : true,
    "aria-describedby": describedBy,
  };
  if (secret.type === "proposed")
    return (
      <li className="py-2">
        <ProposedSecretField
          fieldId={fieldId}
          secret={secret}
          hasShared={options.includes(secret.name)}
          describedBy={describedBy}
          onChange={onChange}
        />
        {describedBy === undefined ? null : (
          <RowError id={describedBy}>{error}</RowError>
        )}
      </li>
    );
  if (secret.type === "new-private")
    return (
      <li className="grid gap-3 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-center">
        <Input
          {...invalid}
          id={fieldId}
          aria-label={t`Secret name`}
          placeholder="API_TOKEN"
          autoComplete="off"
          spellCheck={false}
          className="h-9 font-mono text-xs md:text-xs"
          value={secret.name}
          onChange={(event) => {
            onChange({ ...secret, name: event.target.value });
          }}
        />
        <Input
          {...invalid}
          type="password"
          aria-label={t`Value`}
          placeholder={t`Value`}
          autoComplete="new-password"
          className="h-9"
          value={secret.value}
          onChange={(event) => {
            onChange({ ...secret, value: event.target.value });
          }}
        />
        <Button
          variant="ghost"
          className="justify-self-start max-sm:-ms-2.5 sm:-me-2.5"
          onClick={onDrop}
        >
          <Trans>Cancel</Trans>
        </Button>
      </li>
    );
  if (secret.type === "new-shared")
    return (
      <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3">
        <SearchableSelect
          {...invalid}
          required
          id={fieldId}
          label={t`Shared secret`}
          placeholder={t`Choose a shared secret`}
          searchPlaceholder={t`Search secrets`}
          value={secret.name}
          options={options.map((key) => ({ value: key, label: key }))}
          onValueChange={(name) => {
            onChange({ ...secret, name });
          }}
        />
        <Button variant="ghost" className="-me-2.5" onClick={onDrop}>
          <Trans>Cancel</Trans>
        </Button>
      </li>
    );
  if (secret.type === "unconfirmed") {
    const { id, name, isUnusable } = secret;
    const choose = (removed: boolean) => {
      onChange({ type: "shared", id, name, removed, isConfirmed: true });
      focusSoon(removed ? fieldId : `${fieldId}-state`);
    };
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
        <span className="font-mono text-xs break-all">{name}</span>
        <span className="text-xs text-muted-foreground">
          {isUnusable ? (
            <Trans>Shared, no longer granted to the agent</Trans>
          ) : (
            <Trans>Shared</Trans>
          )}
        </span>
        <span className="-my-1.5 ms-auto -me-2.5 flex gap-1">
          <Button
            id={fieldId}
            variant="ghost"
            size="sm"
            aria-label={t`Keep ${name}`}
            aria-describedby={describedBy}
            onClick={() => {
              choose(false);
            }}
          >
            <Trans>Keep</Trans>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            aria-label={t`Remove ${name}`}
            onClick={() => {
              choose(true);
            }}
          >
            <Trans>Remove</Trans>
          </Button>
        </span>
      </li>
    );
  }
  const name = secret.name;
  const isPrivate = secret.type === "private";
  const isReplacing = secret.type === "private" && secret.value !== null;
  const toggleId = isPrivate ? `${fieldId}-toggle` : fieldId;
  return (
    <li className="space-y-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          id={`${fieldId}-state`}
          tabIndex={-1}
          className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
        >
          <span
            className={cn(
              "font-mono text-xs break-all",
              secret.removed && "text-muted-foreground line-through",
            )}
          >
            {name}
          </span>
          <span className="text-xs text-muted-foreground">
            {secret.type === "shared" ? (
              secret.removed ? (
                <Trans>Removed from this trigger when you save</Trans>
              ) : secret.isConfirmed === true ? (
                <Trans>Shared, kept</Trans>
              ) : (
                <Trans>Shared</Trans>
              )
            ) : secret.removed ? (
              <Trans>Deleted when you save</Trans>
            ) : (
              <Trans>
                Private, set <RelativeTime date={secret.setAt} />
              </Trans>
            )}
          </span>
        </span>
        <span className="-my-1.5 ms-auto -me-2.5 flex gap-1">
          {secret.removed ? (
            <Button
              id={toggleId}
              variant="ghost"
              size="sm"
              aria-label={t`Undo removing ${name}`}
              onClick={() => {
                onChange({ ...secret, removed: false });
                focusSoon(toggleId);
              }}
            >
              <Trans>Undo</Trans>
            </Button>
          ) : (
            <>
              {secret.type === "private" ? (
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={
                    isReplacing
                      ? t`Keep the current value of ${name}`
                      : t`Replace ${name}`
                  }
                  onClick={() => {
                    onChange({ ...secret, value: isReplacing ? null : "" });
                    if (!isReplacing) focusSoon(fieldId);
                  }}
                >
                  {isReplacing ? (
                    <Trans>Keep current value</Trans>
                  ) : (
                    <Trans>Replace</Trans>
                  )}
                </Button>
              ) : null}
              <Button
                id={toggleId}
                variant="ghost"
                size="sm"
                aria-label={t`Remove ${name}`}
                aria-describedby={isPrivate ? undefined : describedBy}
                onClick={() => {
                  onChange(
                    isPrivate
                      ? { ...secret, removed: true, value: null }
                      : { ...secret, removed: true },
                  );
                  focusSoon(toggleId);
                }}
              >
                <Trans>Remove</Trans>
              </Button>
            </>
          )}
        </span>
      </div>
      {secret.type === "private" && secret.value !== null ? (
        <Input
          {...invalid}
          id={fieldId}
          type="password"
          aria-label={t`New value of ${name}`}
          placeholder={t`New value`}
          autoComplete="new-password"
          className="h-9"
          value={secret.value}
          onChange={(event) => {
            onChange({ ...secret, value: event.target.value });
          }}
        />
      ) : null}
    </li>
  );
}
