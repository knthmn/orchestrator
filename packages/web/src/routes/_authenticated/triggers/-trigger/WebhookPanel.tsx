import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import type { WebhookDto, WebhookRequestDto } from "@/definitions/trigger.defn";
import { useRunStatusLabel } from "@/hooks/useRunStatusLabel";
import { orpc } from "@/lib/orpc";

const REFRESH_MS = 15_000;

export function WebhookPanel({
  triggerId,
  webhook,
  onTest,
}: {
  triggerId: string;
  webhook: WebhookDto;
  onTest: (requestId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const [copied, setCopied] = useState("");
  const requests = useQuery({
    ...orpc.triggers.webhookRequests.queryOptions({
      input: { triggerId, limit: 20 },
    }),
    refetchInterval: REFRESH_MS,
  });
  const list = requests.data?.requests ?? [];
  const url = webhook.url;
  const count = webhook.requestCount;
  const key = webhook.signingSecretKey ?? "";
  const kb = Math.round(webhook.maxBodyBytes / 1024);
  const rate = webhook.maxRequestsPerHour;
  const last =
    webhook.lastRequestAt === null
      ? undefined
      : new Intl.DateTimeFormat(i18n.locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(webhook.lastRequestAt);

  return (
    <section className="space-y-3 rounded-md border p-4">
      <h2 className="font-medium">
        <Trans>Webhook</Trans>
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 rounded bg-muted px-2 py-1 text-sm break-all">
          {url}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard.writeText(url).then(() => {
              setCopied(t`Copied the address.`);
            });
          }}
        >
          <Trans>Copy address</Trans>
        </Button>
        <span role="status" className="sr-only">
          {copied}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {key === "" ? (
          <Trans>No signing secret.</Trans>
        ) : webhook.signingSecretSet ? (
          <Trans>Signing secret: {key}.</Trans>
        ) : (
          <Trans>
            The signing secret {key} has no value yet. Enter it in{" "}
            <Link to="/settings/secrets" className="underline">
              Settings, Secrets
            </Link>
            .
          </Trans>
        )}{" "}
        <Trans>
          Bodies up to {kb} KB, {rate} requests per hour. {count} requests so
          far.
        </Trans>{" "}
        {last === undefined ? null : <Trans>Last request {last}.</Trans>}
      </p>
      <h3 className="text-sm font-medium">
        <Trans>Recent requests</Trans>
      </h3>
      {requests.isError ? (
        <p role="alert" className="text-sm text-destructive">
          <Trans>The requests could not be loaded. Reload the page.</Trans>
        </p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Trans>
            No requests yet. Give the address to the service that should call
            it.
          </Trans>
        </p>
      ) : (
        <ul className="divide-y rounded-md border">
          {list.map((request) => (
            <RequestItem key={request.id} request={request} onTest={onTest} />
          ))}
        </ul>
      )}
    </section>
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
  const time = new Intl.DateTimeFormat(i18n.locale, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(request.receivedAt);
  const status = statusLabel(request.runStatus);
  const size = request.bodySize;
  const method = request.method;
  return (
    <li className="px-4 py-2">
      <details>
        <summary className="cursor-pointer text-sm">
          {method} · {time} · <Trans>{size} bytes</Trans> · {status}
        </summary>
        <div className="space-y-2 pt-2">
          <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">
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
            variant="outline"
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
