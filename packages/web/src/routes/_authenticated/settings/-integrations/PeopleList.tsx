import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { isDefinedError } from "@orpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/page/FormDialog";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  type ExternalIdentityDto,
  INTEGRATION_FIELD_MAX_LENGTH,
  type IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

import { IntegrationDisclosure } from "./IntegrationDisclosure";

export function PeopleList({
  integrations,
  identities,
  scopes = [],
}: {
  integrations: IntegrationDto[];
  identities: ExternalIdentityDto[];
  scopes?: ScopeDto[];
}) {
  const scopeIntegrations = integrations.filter(
    (item) => item.agent === null && item.kind !== "oauth",
  );
  const kinds = [
    ...new Map(
      scopeIntegrations.map((item) => [item.kind, item.kindName] as const),
    ),
  ];
  return (
    <Section title={<Trans>People</Trans>}>
      {kinds.length === 0 ? (
        <EmptyState
          title={<Trans>No scope integrations to link accounts.</Trans>}
        />
      ) : null}
      <div className="grid gap-x-8 gap-y-6 xl:grid-cols-2">
        {kinds.map(([kind, kindName]) => (
          <KindPeople
            key={`${kind}:${scopeIntegrations
              .filter((item) => item.kind === kind)
              .map((item) => item.id)
              .join(",")}`}
            kind={kind}
            kindName={kindName}
            scopes={scopes}
            integrations={scopeIntegrations.filter(
              (item) => item.kind === kind,
            )}
            identities={identities.filter((item) => item.kind === kind)}
          />
        ))}
      </div>
    </Section>
  );
}

function KindPeople({
  kind,
  kindName,
  integrations,
  identities,
  scopes,
}: {
  kind: string;
  kindName: string;
  integrations: IntegrationDto[];
  identities: ExternalIdentityDto[];
  scopes: ScopeDto[];
}) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [integrationId, setIntegrationId] = useState(integrations[0]?.id ?? "");
  const [manual, setManual] = useState(false);
  const [externalUserId, setExternalUserId] = useState("");
  const [handle, setHandle] = useState("");
  const [invalid, setInvalid] = useState<string>();
  const [notice, setNotice] = useState("");
  const [removing, setRemoving] = useState<ExternalIdentityDto>();
  const inputId = useId();
  const accountInput = useRef<HTMLInputElement>(null);
  const handleId = useId();
  const errorId = useId();
  const accounts = useQuery({
    ...orpc.integrations.recentAccounts.queryOptions({
      input: { integrationId },
    }),
    enabled: integrationId !== "",
  });
  const AccountsError = accounts.data === undefined ? ErrorState : InlineError;
  const choices = new Map(
    (accounts.data?.accounts ?? []).map((account) => [account.id, account]),
  );
  for (const identity of identities) {
    if (!choices.has(identity.externalUserId))
      choices.set(identity.externalUserId, {
        id: identity.externalUserId,
        label: identity.handle ?? identity.externalUserId,
        handle: identity.handle,
      });
  }
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: orpc.integrations.identities.key(),
    });
  const add = useMutation(
    orpc.integrations.addIdentity.mutationOptions({
      onSuccess: async (_data, { externalUserId: account }) => {
        setExternalUserId("");
        setHandle("");
        await refresh();
        setNotice(t`Added the account ${account}.`);
      },
    }),
  );
  const remove = useMutation(
    orpc.integrations.removeIdentity.mutationOptions({
      onSuccess: async (_data, { externalUserId: account }) => {
        await refresh();
        setRemoving(undefined);
        setNotice(t`Removed the account ${account}.`);
      },
    }),
  );
  const removingName = removing?.handle ?? removing?.externalUserId ?? "";
  const removeLabel = (account: string) => t`Remove ${account}`;
  const exists =
    add.isError &&
    isDefinedError(add.error) &&
    add.error.code === "IDENTITY_EXISTS";
  const error =
    invalid ?? (exists ? t`This account is already listed.` : undefined);
  const save = () => {
    const id = externalUserId.trim();
    const name = handle.trim();
    if (id === "") {
      setInvalid(t`Choose an account or enter its ID.`);
      if (manual) accountInput.current?.focus();
      else document.getElementById(inputId)?.focus();
      return;
    }
    if (
      id.length > INTEGRATION_FIELD_MAX_LENGTH ||
      name.length > INTEGRATION_FIELD_MAX_LENGTH
    ) {
      setInvalid(t`Account ID and handle must be 200 characters or fewer.`);
      return;
    }
    setInvalid(undefined);
    setNotice("");
    add.mutate({
      kind,
      externalUserId: id,
      ...(name === "" ? {} : { handle: name }),
    });
  };
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2">
        <h3 className="font-medium">{kindName}</h3>
        <span className="text-xs text-muted-foreground">
          <Plural
            value={identities.length}
            one="# linked account"
            other="# linked accounts"
          />
        </span>
      </div>
      <p role="status" className="sr-only">
        {notice}
      </p>
      {identities.length === 0 ? (
        <p className="text-muted-foreground">
          <Trans>No linked accounts.</Trans>
        </p>
      ) : (
        <ul className="divide-y border-y">
          {identities.map((identity) => (
            <li
              key={identity.externalUserId}
              className="flex items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0">
                <p className="break-all">
                  {identity.handle ?? identity.externalUserId}
                </p>
                <p className="text-xs text-muted-foreground">
                  {identity.user.name}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                aria-label={removeLabel(identity.externalUserId)}
                isPending={
                  remove.isPending &&
                  remove.variables.externalUserId === identity.externalUserId
                }
                onClick={() => {
                  remove.reset();
                  setRemoving(identity);
                }}
              >
                <Trans>Remove</Trans>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <IntegrationDisclosure title={t`Link a ${kindName} account`}>
        <form
          className="space-y-3"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!add.isPending) save();
          }}
        >
          {integrations.length > 1 ? (
            <Field>
              <FieldLabel htmlFor={`${inputId}-integration`}>
                <Trans>Integration</Trans>
              </FieldLabel>
              <SearchableSelect
                required
                id={`${inputId}-integration`}
                label={t`Integration`}
                value={integrationId}
                options={integrations.map((item) => ({
                  value: item.id,
                  label: item.name,
                  description:
                    scopes.find((scope) => scope.id === item.scopeId)?.name ??
                    item.kindName,
                }))}
                onValueChange={(value) => {
                  setIntegrationId(value);
                  setExternalUserId("");
                  setHandle("");
                }}
              />
            </Field>
          ) : null}
          {manual ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field data-invalid={error !== undefined}>
                <FieldLabel htmlFor={inputId}>
                  <Trans>Account ID</Trans>
                </FieldLabel>
                <Input
                  ref={accountInput}
                  id={inputId}
                  value={externalUserId}
                  autoComplete="off"
                  aria-invalid={error !== undefined}
                  aria-describedby={error === undefined ? undefined : errorId}
                  onChange={(event) => {
                    setExternalUserId(event.target.value);
                    setInvalid(undefined);
                    add.reset();
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={handleId}>
                  <Trans>Handle (optional)</Trans>
                </FieldLabel>
                <Input
                  id={handleId}
                  value={handle}
                  autoComplete="off"
                  onChange={(event) => {
                    setHandle(event.target.value);
                  }}
                />
              </Field>
            </div>
          ) : (
            <>
              {accounts.isPending ? (
                <SkeletonRows
                  variant="prose"
                  rows={1}
                  label={t`Loading recent accounts…`}
                />
              ) : accounts.isError ? (
                <AccountsError
                  message={
                    accounts.data === undefined ? (
                      <Trans>Recent accounts could not be loaded.</Trans>
                    ) : (
                      <Trans>Recent accounts could not be refreshed.</Trans>
                    )
                  }
                  isRetrying={accounts.isFetching}
                  onRetry={() => {
                    void accounts.refetch();
                  }}
                />
              ) : null}
              <Field data-invalid={error !== undefined}>
                <FieldLabel htmlFor={inputId}>
                  <Trans>Recent accounts</Trans>
                </FieldLabel>
                <SearchableSelect
                  required
                  id={inputId}
                  aria-invalid={error !== undefined}
                  aria-describedby={error === undefined ? undefined : errorId}
                  label={t`Recent accounts`}
                  value={externalUserId || null}
                  options={[...choices.values()].map((account) => ({
                    value: account.id,
                    label: account.label,
                    description: account.id,
                  }))}
                  placeholder={t`Choose an account`}
                  onValueChange={(value) => {
                    setExternalUserId(value);
                    setHandle(choices.get(value)?.handle ?? "");
                    setInvalid(undefined);
                    add.reset();
                  }}
                />
              </Field>
              <p className="text-xs text-muted-foreground">
                <Trans>
                  Linked accounts and senders from the latest 500 messages in
                  the last 30 days. Rejected or missing messages are not
                  included.
                </Trans>
              </p>
            </>
          )}
          {error === undefined ? null : (
            <FieldError id={errorId}>{error}</FieldError>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" isPending={add.isPending}>
              <Trans>Add as me</Trans>
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setManual(!manual);
                setExternalUserId("");
                setHandle("");
                setInvalid(undefined);
                add.reset();
              }}
            >
              {manual ? (
                <Trans>Choose recent account</Trans>
              ) : (
                <Trans>Enter account ID</Trans>
              )}
            </Button>
          </div>
        </form>
      </IntegrationDisclosure>
      {add.isError && !exists ? (
        <InlineError
          message={<Trans>The account change could not be saved.</Trans>}
          onRetry={() => {
            save();
          }}
          isRetrying={add.isPending}
        />
      ) : null}
      {removing === undefined ? null : (
        <ConfirmDialog
          title={t`Remove the account ${removingName}?`}
          description={
            <Trans>
              This unlinks the service account from its person. You can link it
              again.
            </Trans>
          }
          confirmLabel={<Trans>Remove account</Trans>}
          onClose={() => {
            setRemoving(undefined);
          }}
          onConfirm={() => {
            remove.mutate({ kind, externalUserId: removing.externalUserId });
          }}
          isPending={remove.isPending}
          error={
            remove.isError ? (
              <Trans>The account could not be removed. Try again.</Trans>
            ) : undefined
          }
        />
      )}
    </div>
  );
}
