import { Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  type ExternalIdentityDto,
  INTEGRATION_FIELD_MAX_LENGTH,
  type IntegrationDto,
} from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

export function PeopleList({
  integrations,
  identities,
}: {
  integrations: IntegrationDto[];
  identities: ExternalIdentityDto[];
}) {
  const kinds = [
    ...new Map(integrations.map((item) => [item.kind, item.kindName] as const)),
  ];
  return (
    <section aria-labelledby="people" className="space-y-4">
      <div className="space-y-1">
        <h3 id="people" className="font-medium">
          <Trans>People</Trans>
        </h3>
        <p className="text-sm text-muted-foreground">
          <Trans>
            Events from accounts listed here reach the agent that owns the
            object, or the default agent. Events from other accounts wake no
            agent, unless the integration wakes the default agent for them.
          </Trans>
        </p>
      </div>
      {kinds.map(([kind, kindName]) => (
        <KindPeople
          key={kind}
          kind={kind}
          kindName={kindName}
          identities={identities.filter((item) => item.kind === kind)}
        />
      ))}
    </section>
  );
}

function KindPeople({
  kind,
  kindName,
  identities,
}: {
  kind: string;
  kindName: string;
  identities: ExternalIdentityDto[];
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [externalUserId, setExternalUserId] = useState("");
  const [handle, setHandle] = useState("");
  const [invalid, setInvalid] = useState<{
    user: string | undefined;
    handle: string | undefined;
  }>({ user: undefined, handle: undefined });
  const [notice, setNotice] = useState("");
  const userInput = useRef<HTMLInputElement>(null);
  const handleInput = useRef<HTMLInputElement>(null);
  const ids = {
    user: useId(),
    handle: useId(),
    error: useId(),
    handleError: useId(),
  };
  const onSuccess = () =>
    queryClient.invalidateQueries({
      queryKey: orpc.integrations.identities.key(),
    });
  const add = useMutation(
    orpc.integrations.addIdentity.mutationOptions({
      onSuccess: async (_data, variables) => {
        const account = variables.externalUserId;
        setExternalUserId("");
        setHandle("");
        await onSuccess();
        setNotice(t`Added the account ${account}.`);
      },
    }),
  );
  const remove = useMutation(
    orpc.integrations.removeIdentity.mutationOptions({
      onSuccess: async (_data, variables) => {
        const account = variables.externalUserId;
        await onSuccess();
        setNotice(t`Removed the account ${account}.`);
      },
    }),
  );
  const exists =
    add.isError &&
    isDefinedError(add.error) &&
    add.error.code === "IDENTITY_EXISTS";
  const error =
    invalid.user ?? (exists ? t`This account is already listed.` : undefined);
  const handleError = invalid.handle;
  const max = INTEGRATION_FIELD_MAX_LENGTH;

  return (
    <div className="space-y-2 text-sm">
      <h4 className="font-medium">{kindName}</h4>
      <p role="status" className="sr-only">
        {notice}
      </p>
      {identities.length === 0 ? (
        <p className="text-muted-foreground">
          <Trans>No people yet.</Trans>
        </p>
      ) : (
        <ul className="divide-y">
          {identities.map((identity) => {
            const account = identity.externalUserId;
            const userName = identity.user.name;
            return (
              <li
                key={account}
                className="flex items-center justify-between gap-2 py-1"
              >
                <span className="break-all">
                  <span className="font-mono">{account}</span>
                  {identity.handle === null ? null : (
                    <span className="text-muted-foreground">
                      {" · "}
                      {identity.handle}
                    </span>
                  )}
                  {" · "}
                  <Trans>is {userName}</Trans>
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t`Remove ${account}`}
                  isPending={
                    remove.isPending &&
                    remove.variables.externalUserId === account
                  }
                  onClick={() => {
                    remove.mutate(
                      { kind, externalUserId: account },
                      {
                        onSuccess: () => {
                          userInput.current?.focus();
                        },
                      },
                    );
                  }}
                >
                  <Trans>Remove</Trans>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        noValidate
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = externalUserId.trim();
          const trimmedHandle = handle.trim();
          const problems = {
            user:
              trimmed === ""
                ? t`Enter the account ID.`
                : trimmed.length > max
                  ? t`Shorten the account ID to ${max} characters or fewer.`
                  : undefined,
            handle:
              trimmedHandle.length > max
                ? t`Shorten the handle to ${max} characters or fewer.`
                : undefined,
          };
          setInvalid(problems);
          setNotice("");
          if (problems.user !== undefined) {
            userInput.current?.focus();
            return;
          }
          if (problems.handle !== undefined) {
            handleInput.current?.focus();
            return;
          }
          add.mutate({
            kind,
            externalUserId: trimmed,
            ...(trimmedHandle === "" ? {} : { handle: trimmedHandle }),
          });
        }}
      >
        <Field data-invalid={error !== undefined} className="w-56">
          <FieldLabel htmlFor={ids.user}>
            <Trans>Account ID</Trans>
          </FieldLabel>
          <Input
            ref={userInput}
            id={ids.user}
            value={externalUserId}
            autoComplete="off"
            aria-invalid={error !== undefined}
            aria-describedby={error === undefined ? undefined : ids.error}
            onChange={(event) => {
              setExternalUserId(event.target.value);
              if (exists) add.reset();
            }}
          />
        </Field>
        <Field data-invalid={handleError !== undefined} className="w-40">
          <FieldLabel htmlFor={ids.handle}>
            <Trans>Handle (optional)</Trans>
          </FieldLabel>
          <Input
            ref={handleInput}
            id={ids.handle}
            value={handle}
            autoComplete="off"
            aria-invalid={handleError !== undefined}
            aria-describedby={
              handleError === undefined ? undefined : ids.handleError
            }
            onChange={(event) => {
              setHandle(event.target.value);
            }}
          />
        </Field>
        <Button type="submit" variant="outline" isPending={add.isPending}>
          <Trans>Add as me</Trans>
        </Button>
        {error === undefined ? null : (
          <FieldError id={ids.error} className="w-full">
            {error}
          </FieldError>
        )}
        {handleError === undefined ? null : (
          <FieldError id={ids.handleError} className="w-full">
            {handleError}
          </FieldError>
        )}
      </form>
      {(add.isError && !exists) || remove.isError ? (
        <p role="alert" className="text-destructive">
          <Trans>The change could not be saved. Try again.</Trans>
        </p>
      ) : null}
    </div>
  );
}
