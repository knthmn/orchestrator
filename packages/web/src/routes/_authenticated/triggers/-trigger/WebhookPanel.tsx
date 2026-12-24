import { Trans, useLingui } from "@lingui/react/macro";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { Fact, Facts } from "@/components/page/Facts";
import {
  EmptyState,
  ErrorState,
  SkeletonRows,
} from "@/components/page/ListStates";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { Button } from "@/components/ui/button";
import { RelativeTime } from "@/components/ui/relative-time";
import type {
  WebhookDto,
  WebhookRequestCursor,
  WebhookRequestDto,
} from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";

import { REFRESH_MS } from "./refresh";
import { CopyAddress } from "./TriggerControls";

export function WebhookPanel({
  triggerId,
  webhook,
  ownedByPerson,
  onTest,
}: {
  triggerId: string;
  webhook: WebhookDto;
  ownedByPerson: boolean;
  onTest: (requestId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const requests = useInfiniteQuery({
    ...orpc.triggers.webhookRequests.infiniteOptions({
      input: (before: WebhookRequestCursor | undefined) => ({
        triggerId,
        limit: 20,
        ...(before === undefined ? {} : { before }),
      }),
      initialPageParam: undefined,
      getNextPageParam: (page) => page.nextCursor ?? undefined,
    }),
    refetchInterval: REFRESH_MS,
  });
  const list = requests.data?.pages.flatMap((page) => page.requests) ?? [];
  const number = new Intl.NumberFormat(i18n.locale);
  const key = webhook.signingSecretKey;
  return (
    <>
      <Section title={<Trans>Webhook</Trans>}>
        <div className="space-y-5">
          <CopyAddress url={webhook.url} />
          <Facts>
            <Fact label={<Trans>Signing secret</Trans>}>
              {webhook.signing === "private" ? (
                t`Private to this webhook`
              ) : key === null ? (
                t`None`
              ) : (
                <Link
                  to="/settings/secrets"
                  className="break-all hover:underline"
                >
                  {key}
                </Link>
              )}
            </Fact>
            <Fact label={<Trans>Body limit</Trans>}>
              {number.format(Math.round(webhook.maxBodyBytes / 1024))}{" "}
              <Trans>KB</Trans>
            </Fact>
            <Fact label={<Trans>Requests per hour</Trans>}>
              {number.format(webhook.maxRequestsPerHour)}
            </Fact>
            <Fact label={<Trans>Total requests</Trans>}>
              {number.format(webhook.requestCount)}
            </Fact>
            <Fact label={<Trans>Last request</Trans>}>
              {webhook.lastRequestAt === null ? (
                t`Never`
              ) : (
                <RelativeTime date={webhook.lastRequestAt} />
              )}
            </Fact>
          </Facts>
          {webhook.signingState === "missing" ? (
            <div className="space-y-1">
              <StateIndicator state="attention">
                {webhook.signingSecretDeleted ? (
                  <Trans>Signing secret was deleted</Trans>
                ) : (
                  <Trans>Signing secret has no value</Trans>
                )}
              </StateIndicator>
              {ownedByPerson ? (
                <p className="text-sm">
                  {webhook.signingSecretDeleted ? (
                    <Trans>
                      Requests are refused. Choose a signing secret below and
                      save.
                    </Trans>
                  ) : (
                    <Trans>Requests are refused until it has one.</Trans>
                  )}
                </p>
              ) : null}
              {key === null || webhook.signingSecretDeleted ? null : (
                <p className="text-sm">
                  <Link to="/settings/secrets" className="underline">
                    <Trans>Enter the secret in Settings</Trans>
                  </Link>
                </p>
              )}
            </div>
          ) : null}
        </div>
      </Section>
      <Section title={<Trans>Requests</Trans>} count={list.length}>
        {requests.isPending ? (
          <SkeletonRows label={t`Loading requests`} />
        ) : requests.isError && list.length === 0 ? (
          <ErrorState
            message={t`The requests could not be loaded.`}
            onRetry={() => {
              void requests.refetch();
            }}
            isRetrying={requests.isFetching}
          />
        ) : list.length === 0 ? (
          <EmptyState
            title={t`No requests yet`}
            description={t`Give the webhook address to the service that should call it.`}
          />
        ) : (
          <ul className="divide-y border-y">
            {list.map((request) => (
              <RequestItem key={request.id} request={request} onTest={onTest} />
            ))}
          </ul>
        )}
        {requests.isError && list.length > 0 ? (
          <ErrorState
            message={t`The requests could not be loaded.`}
            onRetry={() => {
              if (requests.isFetchNextPageError) void requests.fetchNextPage();
              else void requests.refetch();
            }}
            isRetrying={requests.isFetching}
          />
        ) : null}
        {requests.hasNextPage ? (
          <div className="mt-3">
            <Button
              variant="ghost"
              isPending={requests.isFetchingNextPage}
              disabled={requests.isFetching && !requests.isFetchingNextPage}
              onClick={() => {
                if (!requests.isFetching) void requests.fetchNextPage();
              }}
            >
              <Trans>Load older requests</Trans>
            </Button>
          </div>
        ) : null}
      </Section>
    </>
  );
}

function RequestItem({
  request,
  onTest,
}: {
  request: WebhookRequestDto;
  onTest: (requestId: string) => void;
}) {
  const { i18n } = useLingui();
  const statusLabel = useRunStatusLabel();
  const size = new Intl.NumberFormat(i18n.locale, {
    style: "unit",
    unit: "byte",
    unitDisplay: "short",
  }).format(request.bodySize);
  return (
    <li className="py-3">
      <details>
        <summary className="cursor-pointer rounded-sm text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="inline-flex flex-wrap items-center gap-x-6 gap-y-2 align-middle">
            <span className="font-medium">{request.method}</span>
            <RelativeTime date={request.receivedAt} />
            <span className="text-xs text-muted-foreground tabular-nums">
              {size}
            </span>
            <StateIndicator
              state={
                request.runStatus === "failed"
                  ? "failed"
                  : request.runStatus === "pending"
                    ? "working"
                    : "quiet"
              }
            >
              {statusLabel(request.runStatus)}
            </StateIndicator>
          </span>
        </summary>
        <div className="space-y-3 pt-3">
          <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 text-xs break-all whitespace-pre-wrap">
            {[
              `${request.method} ${request.query}`,
              ...request.headers.map(([name, value]) => `${name}: ${value}`),
              "",
              request.bodyText,
            ].join("\n")}
          </pre>
          {request.bodyCut ? (
            <p className="text-xs text-muted-foreground">
              <Trans>The body is cut at 20,000 characters.</Trans>
            </p>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onTest(request.id);
            }}
          >
            <Trans>Test the handler on this request</Trans>
          </Button>
        </div>
      </details>
    </li>
  );
}
