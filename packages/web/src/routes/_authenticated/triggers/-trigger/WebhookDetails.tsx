import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import { AlertTriangleIcon } from "lucide-react";

import { CopyField } from "@/components/page/CopyField";
import { buttonVariants } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { RelativeTime } from "@/components/ui/relative-time";
import type { TriggerDto, WebhookDto } from "@/definitions/trigger.defn";

import { formatBytes } from "./formatLimits";
import { Notice } from "./Notice";
import { Row } from "./Rows";

export function WebhookAddress({
  trigger,
  webhook,
  issuedKey,
}: {
  trigger: TriggerDto;
  webhook: WebhookDto;
  issuedKey?: string | undefined;
}) {
  const { t } = useLingui();
  const sharedKey = webhook.signingSecretKey;
  const address = <CopyField label={t`Address`} value={webhook.url} />;
  return (
    <>
      {webhook.signingState === "missing" ? (
        <Notice
          action={
            webhook.signing === "shared" && !webhook.signingSecretDeleted ? (
              <Link
                to="/settings/secrets"
                className={cn(buttonVariants({ variant: "outline" }))}
              >
                <Trans>Open secrets</Trans>
              </Link>
            ) : trigger.owner === null ? (
              <Link
                to="/settings/integrations/webhooks/$triggerId/edit"
                params={{ triggerId: trigger.id }}
                search={{ addKey: true }}
                className={cn(buttonVariants({ variant: "outline" }))}
              >
                <Trans>Add key</Trans>
              </Link>
            ) : undefined
          }
        >
          {trigger.owner !== null ? (
            <Trans>
              The signing key has no value, so the handler cannot check
              signatures. Requests still run it.
            </Trans>
          ) : webhook.signingSecretDeleted ? (
            <Trans>
              Requests are refused: the shared secret with the signing key was
              deleted.
            </Trans>
          ) : webhook.signing === "shared" ? (
            <Trans>
              Requests are refused until the shared secret{" "}
              <span className="font-mono text-xs">{sharedKey}</span> has a
              value.
            </Trans>
          ) : (
            <Trans>Requests are refused until you add the signing key.</Trans>
          )}
        </Notice>
      ) : null}
      {issuedKey === undefined ? (
        address
      ) : (
        <div className="space-y-4 border-y py-4">
          {address}
          <CopyField
            label={t`Signing key`}
            value={issuedKey}
            hint={
              <Trans>
                Copy it now and give it to the service. It cannot be shown again
                after you leave this page.
              </Trans>
            }
          />
        </div>
      )}
    </>
  );
}

export function WebhookRows({
  part,
  webhook,
}: {
  part: "signing" | "rest";
  webhook: WebhookDto;
}) {
  const { t, i18n } = useLingui();
  if (part === "signing") {
    const key = webhook.signingSecretKey;
    return (
      <Row label={<Trans>Signing key</Trans>}>
        {webhook.signingState === "unsigned" ? (
          <span className="inline-flex items-start gap-1.5">
            <AlertTriangleIcon
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-attention"
            />
            <Trans>No signing key: anyone with the address can call it</Trans>
          </span>
        ) : webhook.signingState === "missing" ? (
          webhook.signingSecretDeleted ? (
            <Trans>Key missing because its shared secret was deleted</Trans>
          ) : (
            <Trans>Key missing</Trans>
          )
        ) : (
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {key === null ? (
              <Trans>Key set</Trans>
            ) : (
              <Trans>
                Key set, from the shared secret{" "}
                <Link
                  to="/settings/secrets"
                  className="font-mono text-xs break-all underline-offset-4 hover:underline"
                >
                  {key}
                </Link>
              </Trans>
            )}
            <InfoHint label={t`Signing key`}>
              <Trans>
                The handler code must check the signature. The server does not
                enforce it.
              </Trans>
            </InfoHint>
          </span>
        )}
      </Row>
    );
  }
  const size = formatBytes(i18n.locale, webhook.maxBodyBytes);
  const rate = new Intl.NumberFormat(i18n.locale).format(
    webhook.maxRequestsPerHour,
  );
  return (
    <>
      {webhook.purpose === "" ? null : (
        <Row label={<Trans>Purpose</Trans>}>{webhook.purpose}</Row>
      )}
      {webhook.lastRequestAt === null ? null : (
        <Row label={<Trans>Last request</Trans>}>
          <RelativeTime date={webhook.lastRequestAt} />
        </Row>
      )}
      <Row label={<Trans>Limits</Trans>}>
        <Trans>
          {size} per request, {rate} requests per hour
        </Trans>
      </Row>
    </>
  );
}
