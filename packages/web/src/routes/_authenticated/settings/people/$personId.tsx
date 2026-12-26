import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { routeCrumbs } from "@/components/page/Breadcrumbs";
import { DataTable } from "@/components/page/DataTable";
import { Fact, Facts } from "@/components/page/Facts";
import { ConfirmDialog } from "@/components/page/FormDialog";
import {
  EmptyState,
  ErrorState,
  InlineError,
  SkeletonRows,
} from "@/components/page/ListStates";
import { PageHeader } from "@/components/page/Page";
import { Section } from "@/components/page/Section";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  ExternalIdentityRef,
  LinkedAccountDto,
} from "@/definitions/integration.defn";
import { authClient } from "@/lib/authClient";
import { orpc } from "@/lib/orpc";

import { takeIdentityLinkResult } from "../-people/identityLinkResult";
import { LinkAccountDialog } from "../-people/LinkAccountDialog";
import { useLinkAccount } from "../-people/useLinkAccount";
import {
  accountHost,
  accountLabel,
  accountName,
  personName,
  usePeopleLabels,
} from "../-people/usePeopleLabels";

export const Route = createFileRoute(
  "/_authenticated/settings/people/$personId",
)({
  component: PersonPage,
  staticData: {
    crumbs: routeCrumbs({
      query: () => orpc.integrations.people.queryOptions(),
      crumbs: ({ i18n, data, params }) => {
        const fallback = i18n._(msg`Person`);
        const person = data?.people.find(
          (item) => item.id === params["personId"],
        );
        return [
          {
            label:
              data === undefined
                ? undefined
                : person === undefined
                  ? fallback
                  : personName(person),
            fallback,
          },
        ];
      },
    }),
  },
});

const getId = (account: LinkedAccountDto) =>
  `${account.kind}:${account.externalUserId}`;

const isSame = (account: ExternalIdentityRef, ref: ExternalIdentityRef) =>
  account.kind === ref.kind && account.externalUserId === ref.externalUserId;

function PersonPage() {
  const { personId } = Route.useParams();
  const { t } = useLingui();
  const labels = usePeopleLabels();
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const people = useQuery(orpc.integrations.people.queryOptions());
  const kinds = useQuery(orpc.integrations.kinds.queryOptions());
  const [linkResult, setLinkResult] = useState(takeIdentityLinkResult);
  const [notice, setNotice] = useState("");
  const [linking, setLinking] = useState(false);
  const [removing, setRemoving] = useState<LinkedAccountDto>();
  const accountsRef = useRef<HTMLDivElement>(null);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: orpc.integrations.people.key(),
      }),
      queryClient.invalidateQueries({
        queryKey: orpc.integrations.suggestedAccounts.key(),
      }),
    ]);
  const remove = useMutation(
    orpc.integrations.removeIdentity.mutationOptions({
      onSuccess: async (_data, ref) => {
        const removed = people.data?.people
          .flatMap((item) => item.accounts)
          .find((account) => isSame(account, ref));
        const name =
          removed === undefined ? ref.externalUserId : accountLabel(removed);
        await refresh();
        setRemoving((current) =>
          current !== undefined && isSame(current, ref) ? undefined : current,
        );
        setLinkResult(undefined);
        setNotice(t`Removed ${name}.`);
      },
    }),
  );
  const link = useLinkAccount(async (label) => {
    await refresh();
    setNotice(t`Linked ${label}.`);
  });
  const isBusy = link.isPending || remove.isPending;
  const startAction = () => {
    link.reset();
    remove.reset();
    setNotice("");
    setLinkResult(undefined);
  };
  useEffect(() => {
    if (notice !== "") accountsRef.current?.focus();
  }, [notice]);
  const queries = [people, kinds];
  const failed = queries.filter((query) => query.isError);
  const ReadError = failed.some((query) => query.data === undefined)
    ? ErrorState
    : InlineError;
  const error =
    failed.length === 0 ? null : (
      <ReadError
        message={<Trans>The person could not be loaded.</Trans>}
        onRetry={() => {
          for (const query of failed) void query.refetch();
        }}
        isRetrying={failed.some((query) => query.isFetching)}
      />
    );
  if (people.data === undefined || kinds.data === undefined)
    return error ?? <SkeletonRows label={t`Loading person…`} />;
  const person = people.data.people.find((item) => item.id === personId);
  if (person === undefined)
    return (
      <>
        <PageHeader title={<Trans>Person not found</Trans>} />
        {error}
      </>
    );
  const name = personName(person);
  const own = session.data?.user.id === person.id;
  const kindList = kinds.data.kinds;
  const removingName = removing === undefined ? "" : accountLabel(removing);
  const linkedService =
    linkResult === undefined ? "" : labels.service(linkResult.kind, kindList);
  return (
    <div className="space-y-6">
      <PageHeader title={own ? t`${name} (you)` : name} />
      {error}
      <Facts>
        <Fact label={<Trans>Sign-in email</Trans>}>{person.email}</Fact>
      </Facts>
      <div
        ref={accountsRef}
        tabIndex={-1}
        className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Section
          title={<Trans>Linked accounts</Trans>}
          count={person.accounts.length}
          action={
            own ? (
              <Button
                size="sm"
                isPending={link.isPending}
                disabled={remove.isPending}
                onClick={() => {
                  startAction();
                  setLinking(true);
                }}
              >
                <PlusIcon aria-hidden />
                <Trans>Link account</Trans>
              </Button>
            ) : undefined
          }
        >
          {own && linkResult?.error !== undefined ? (
            <p
              role="alert"
              className="pb-2 text-sm [overflow-wrap:anywhere] text-destructive"
            >
              {linkResult.error}
            </p>
          ) : (
            <p
              role="status"
              className="text-sm [overflow-wrap:anywhere] text-muted-foreground not-empty:pb-2"
            >
              {own && linkResult !== undefined
                ? t`Your ${linkedService} account is linked.`
                : notice}
            </p>
          )}
          {remove.isError && removing === undefined ? (
            <p role="alert" className="pb-2 text-sm text-destructive">
              <Trans>The account could not be removed. Try again.</Trans>
            </p>
          ) : null}
          {link.isError && !linking ? (
            <p role="alert" className="pb-2 text-sm text-destructive">
              {link.exists ? (
                <Trans>This account is already linked to someone.</Trans>
              ) : (
                <Trans>The account could not be linked. Try again.</Trans>
              )}
            </p>
          ) : null}
          {person.accounts.length === 0 ? (
            <EmptyState
              title={<Trans>No linked accounts.</Trans>}
              description={
                <Trans>
                  An account with the same email is linked when it first sends
                  an event.
                </Trans>
              }
            />
          ) : (
            <div className="@container">
              <DataTable
                caption={t`Linked accounts`}
                rows={person.accounts}
                getRowId={getId}
                columns={[
                  {
                    id: "account",
                    header: (
                      <span className="@max-[32rem]:sr-only">
                        <Trans>Account</Trans>
                      </span>
                    ),
                    keepOnMobile: true,
                    cell: (account) => (
                      <div className="min-w-0 py-2">
                        <p
                          className="truncate font-medium"
                          title={accountName(account)}
                        >
                          {accountName(account)}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {labels.service(
                            account.kind,
                            kindList,
                            accountHost(account),
                          )}
                        </p>
                        <p className="text-xs whitespace-normal text-muted-foreground @min-[32rem]:hidden">
                          {labels.linkedVia[account.source]},{" "}
                          <RelativeTime date={account.linkedAt} />
                        </p>
                      </div>
                    ),
                  },
                  {
                    id: "via",
                    header: t`Linked via`,
                    className: "w-36",
                    cell: (account) => labels.sources[account.source],
                  },
                  {
                    id: "linked",
                    header: t`Linked`,
                    className: "w-32 text-muted-foreground",
                    cell: (account) => <RelativeTime date={account.linkedAt} />,
                  },
                  {
                    id: "remove",
                    header: (
                      <span className="sr-only">
                        <Trans>Actions</Trans>
                      </span>
                    ),
                    keepOnMobile: true,
                    align: "end",
                    className: "w-24",
                    cell: (account) => {
                      const label = accountLabel(account);
                      const isRemoving =
                        remove.isPending && isSame(account, remove.variables);
                      return (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="pointer-coarse:h-11"
                          aria-label={t`Remove ${label}`}
                          disabled={isBusy && !isRemoving}
                          isPending={isRemoving}
                          onClick={() => {
                            startAction();
                            setRemoving(account);
                          }}
                        >
                          <Trans>Remove</Trans>
                        </Button>
                      );
                    },
                  },
                ]}
              />
            </div>
          )}
        </Section>
      </div>
      {linking ? (
        <LinkAccountDialog
          kinds={kindList}
          link={link}
          onClose={() => {
            setLinking(false);
          }}
        />
      ) : null}
      {removing === undefined ? null : (
        <ConfirmDialog
          title={t`Remove ${removingName}?`}
          description={
            removing.source === "email" ? (
              <Trans>
                Its events no longer count as from {name}. While the emails
                match, its next event links it again.
              </Trans>
            ) : (
              <Trans>Its events no longer count as from {name}.</Trans>
            )
          }
          confirmLabel={<Trans>Remove account</Trans>}
          onClose={() => {
            setRemoving(undefined);
          }}
          onConfirm={() => {
            remove.mutate({
              kind: removing.kind,
              externalUserId: removing.externalUserId,
            });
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
