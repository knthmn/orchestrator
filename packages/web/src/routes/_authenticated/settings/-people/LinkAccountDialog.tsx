import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";

import { FormDialog } from "@/components/page/FormDialog";
import {
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { formatExactTime } from "@/components/ui/relative-time";
import { SearchableSelect } from "@/components/ui/searchable-select";
import {
  INTEGRATION_FIELD_MAX_LENGTH,
  type IntegrationKindDto,
} from "@/definitions/integration.defn";
import { orpc } from "@/lib/orpc";

import type { LinkAccount } from "./useLinkAccount";
import { accountHost, usePeopleLabels } from "./usePeopleLabels";

const serviceValue = (kind: string, host: string | null) =>
  host === null ? kind : `${kind}/${host}`;

export function LinkAccountDialog({
  kinds,
  link,
  onClose,
}: {
  kinds: IntegrationKindDto[];
  link: LinkAccount;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const labels = usePeopleLabels();
  const [kind, setKind] = useState(kinds[0]?.kind ?? "");
  const [host, setHost] = useState<string | null>(null);
  const [mode, setMode] = useState<"pick" | "id">();
  const [accountId, setAccountId] = useState("");
  const [pickedLabel, setPickedLabel] = useState("");
  const [handle, setHandle] = useState("");
  const [invalid, setInvalid] = useState<string>();
  const [invalidHandle, setInvalidHandle] = useState<string>();
  const serviceId = useId();
  const inputId = useId();
  const handleId = useId();
  const errorId = useId();
  const handleErrorId = useId();
  const signIn = useQuery(orpc.oauth.identityApps.queryOptions());
  const suggested = useQuery({
    ...orpc.integrations.suggestedAccounts.queryOptions({ input: { kind } }),
    enabled: kind !== "",
  });
  const connections = useQuery({
    ...orpc.integrations.list.queryOptions(),
    enabled: kinds.some((item) => item.kind === "gitlab"),
  });
  const gitlabHosts = [
    ...new Set(
      (connections.data?.integrations ?? []).flatMap((item) =>
        item.kind === "gitlab" && item.serviceHost !== null
          ? [item.serviceHost]
          : [],
      ),
    ),
  ].toSorted();
  const services = kinds.flatMap((item) =>
    [null, ...(item.kind === "gitlab" ? gitlabHosts : [])].map((itemHost) => ({
      kind: item.kind,
      host: itemHost,
      value: serviceValue(item.kind, itemHost),
      label: labels.service(item.kind, kinds, itemHost),
    })),
  );
  const accounts = (suggested.data?.accounts ?? []).filter(
    ({ id }) => accountHost({ kind, externalUserId: id }) === host,
  );
  const byId = mode === undefined ? accounts.length === 0 : mode === "id";
  const start = useMutation({
    ...orpc.oauth.startIdentityLink.mutationOptions(),
    retry: false,
  });
  const { isPending, exists, notSuggested } = link;
  const isBusy = isPending || start.isPending;
  const reset = () => {
    setInvalid(undefined);
    link.reset();
  };
  const clear = () => {
    setAccountId("");
    setPickedLabel("");
    setHandle("");
    setInvalidHandle(undefined);
    reset();
  };
  const refused = exists || notSuggested;
  useEffect(() => {
    if (!refused) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById(inputId)?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [refused, inputId]);
  const fieldError =
    invalid ??
    (exists
      ? t`This account is already linked to someone.`
      : notSuggested
        ? t`This account is no longer suggested. Choose another or enter its ID.`
        : undefined);
  const failed = link.isError && !refused;
  const submit = () => {
    const entered = accountId.trim();
    const id = byId && host !== null ? `${host}/${entered}` : entered;
    const name = handle.trim();
    if (entered === "") {
      setInvalid(byId ? t`Enter the account ID.` : t`Choose an account.`);
      document.getElementById(inputId)?.focus();
      return;
    }
    if (byId && kind === "gitlab" && !/^[1-9][0-9]*$/.test(entered)) {
      setInvalid(t`Enter the numeric user ID.`);
      document.getElementById(inputId)?.focus();
      return;
    }
    const longId = id.toLowerCase().length > INTEGRATION_FIELD_MAX_LENGTH;
    const longHandle = byId && name.length > INTEGRATION_FIELD_MAX_LENGTH;
    if (longId || longHandle) {
      if (longId) setInvalid(t`Use 200 characters or fewer.`);
      if (longHandle) setInvalidHandle(t`Use 200 characters or fewer.`);
      document.getElementById(longId ? inputId : handleId)?.focus();
      return;
    }
    reset();
    if (byId)
      link.byId.mutate(
        {
          kind,
          externalUserId: id,
          ...(name === "" ? {} : { handle: name }),
        },
        { onSuccess: onClose },
      );
    else
      link.suggested.mutate(
        { kind, externalUserId: id },
        { onSuccess: onClose },
      );
  };
  const signInKinds = (["github", "gitlab"] as const).filter(
    (item) => signIn.data?.[item] !== undefined,
  );
  const invalidProps = {
    "aria-invalid": fieldError !== undefined,
    "aria-describedby": fieldError === undefined ? undefined : errorId,
  };
  return (
    <FormDialog
      title={<Trans>Link account</Trans>}
      submitLabel={<Trans>Link to me</Trans>}
      isPending={isPending}
      submitDisabled={start.isPending}
      error={
        failed ? (
          <Trans>The account could not be linked. Try again.</Trans>
        ) : start.isError ? (
          <Trans>The sign-in could not start. Try again.</Trans>
        ) : undefined
      }
      onClose={onClose}
      onSubmit={submit}
    >
      {signIn.isError ? (
        <InlineError
          message={<Trans>Sign-in options could not be loaded.</Trans>}
          onRetry={() => void signIn.refetch()}
          isRetrying={signIn.isFetching}
        />
      ) : null}
      {signInKinds.length === 0 ? null : (
        <>
          <div className="flex flex-wrap gap-2">
            {signInKinds.map((item) => {
              const service = labels.service(item, kinds);
              return (
                <Button
                  key={item}
                  type="button"
                  variant="outline"
                  className="focus-visible:ring-offset-0 focus-visible:ring-inset"
                  isPending={start.isPending && start.variables.kind === item}
                  disabled={
                    isPending ||
                    (start.isPending && start.variables.kind !== item)
                  }
                  onClick={() => {
                    start.mutate(
                      { kind: item },
                      {
                        onSuccess: ({ url }) => {
                          window.location.assign(url);
                        },
                      },
                    );
                  }}
                >
                  <Trans>Sign in with {service}</Trans>
                </Button>
              );
            })}
          </div>
          <p className="text-sm text-muted-foreground">
            <Trans>Or link an account without signing in:</Trans>
          </p>
        </>
      )}
      {connections.isError ? (
        <InlineError
          message={<Trans>GitLab instances could not be loaded.</Trans>}
          onRetry={() => void connections.refetch()}
          isRetrying={connections.isFetching}
        />
      ) : null}
      <Field>
        <FieldLabel htmlFor={serviceId}>
          <Trans>Service</Trans>
        </FieldLabel>
        <SearchableSelect
          required
          search={false}
          id={serviceId}
          disabled={isBusy}
          label={t`Service`}
          value={serviceValue(kind, host)}
          options={services.map(({ value, label }) => ({ value, label }))}
          onValueChange={(value) => {
            const service = services.find((item) => item.value === value);
            if (service === undefined) return;
            setKind(service.kind);
            setHost(service.host);
            setMode(undefined);
            clear();
          }}
        />
      </Field>
      {suggested.isPending ? (
        <SkeletonRows
          variant="prose"
          rows={1}
          label={t`Loading recent accounts…`}
        />
      ) : (
        <>
          {suggested.isError && suggested.data === undefined ? (
            <ErrorState
              message={<Trans>Recent accounts could not be loaded.</Trans>}
              onRetry={() => void suggested.refetch()}
              isRetrying={suggested.isFetching}
            />
          ) : suggested.isError ? (
            <InlineError
              message={<Trans>Recent accounts could not be refreshed.</Trans>}
              onRetry={() => void suggested.refetch()}
              isRetrying={suggested.isFetching}
            />
          ) : null}
          <Field data-invalid={fieldError !== undefined}>
            <FieldLabel htmlFor={inputId}>
              {byId ? <Trans>Account ID</Trans> : <Trans>Account</Trans>}
            </FieldLabel>
            {byId ? (
              <Input
                id={inputId}
                value={accountId}
                autoComplete="off"
                readOnly={isBusy}
                {...invalidProps}
                onChange={(event) => {
                  setMode("id");
                  setAccountId(event.target.value);
                  reset();
                }}
              />
            ) : (
              <SearchableSelect
                required
                id={inputId}
                label={t`Account`}
                placeholder={t`Choose an account that recently sent an event`}
                value={accountId || null}
                unknownLabel={pickedLabel}
                disabled={isBusy}
                {...invalidProps}
                options={accounts.map((account) => {
                  const time = formatExactTime(
                    i18n.locale,
                    account.lastEventAt,
                  );
                  const { id } = account;
                  return {
                    value: id,
                    label: account.label,
                    description:
                      account.label === id
                        ? t`Last event ${time}`
                        : t`${id}, last event ${time}`,
                    selectedLabel: account.label,
                  };
                })}
                onValueChange={(value) => {
                  setMode("pick");
                  setAccountId(value);
                  setPickedLabel(
                    accounts.find((account) => account.id === value)?.label ??
                      value,
                  );
                  reset();
                }}
              />
            )}
            {fieldError === undefined ? null : (
              <FieldError id={errorId}>{fieldError}</FieldError>
            )}
          </Field>
          {byId ? (
            <Field data-invalid={invalidHandle !== undefined}>
              <FieldLabel htmlFor={handleId}>
                <Trans>Handle (optional)</Trans>
              </FieldLabel>
              <Input
                id={handleId}
                value={handle}
                autoComplete="off"
                readOnly={isBusy}
                aria-invalid={invalidHandle !== undefined}
                aria-describedby={
                  invalidHandle === undefined ? undefined : handleErrorId
                }
                onChange={(event) => {
                  setMode("id");
                  setHandle(event.target.value);
                  setInvalidHandle(undefined);
                }}
              />
              {invalidHandle === undefined ? null : (
                <FieldError id={handleErrorId}>{invalidHandle}</FieldError>
              )}
            </Field>
          ) : null}
          {accounts.length === 0 && mode !== "pick" ? null : (
            <Button
              type="button"
              variant="outline"
              className="justify-self-start"
              disabled={isBusy}
              onClick={() => {
                setMode(byId ? "pick" : "id");
                clear();
              }}
            >
              {byId ? (
                <Trans>Choose a recent account</Trans>
              ) : (
                <Trans>Enter an ID instead</Trans>
              )}
            </Button>
          )}
        </>
      )}
    </FormDialog>
  );
}
