import { Trans, useLingui } from "@lingui/react/macro";

import { CopyField } from "@/components/page/CopyField";
import { StateIndicator } from "@/components/page/StateIndicator";
import { TextField } from "@/components/page/TextField";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { RelativeTime } from "@/components/ui/relative-time";
import {
  GMAIL_PUSH_PUBLISHER,
  type OAuthAppDto,
} from "@/definitions/oauth.defn";

import { pushesRejected } from "./oauthAppAttention";

function PushStatus({ push }: { push: NonNullable<OAuthAppDto["push"]> }) {
  if (push.rejectedAt !== null && pushesRejected(push)) {
    const count = push.rejectedLastHour;
    return (
      <div className="space-y-1 text-sm">
        <StateIndicator state="failed">
          <Trans>Last push rejected</Trans>
        </StateIndicator>
        <p className="text-muted-foreground">
          <RelativeTime date={push.rejectedAt} />
          {push.rejectReason === null ? "" : `: ${push.rejectReason}`}{" "}
          {count > 1 ? <Trans>{count} rejected in the last hour.</Trans> : null}
        </p>
      </div>
    );
  }
  if (push.lastPushAt === null)
    return (
      <p className="text-sm text-muted-foreground">
        <Trans>No pushes received yet.</Trans>
      </p>
    );
  return (
    <p className="text-sm text-muted-foreground">
      <Trans>
        Last push <RelativeTime date={push.lastPushAt} />.
      </Trans>
    </p>
  );
}

export function GmailPushFields({
  push,
  topic,
  serviceAccount,
  topicError,
  serviceAccountError,
  onTopicChange,
  onServiceAccountChange,
}: {
  push: OAuthAppDto["push"] | undefined;
  topic: string;
  serviceAccount: string;
  topicError: string | undefined;
  serviceAccountError: string | undefined;
  onTopicChange: (value: string) => void;
  onServiceAccountChange: (value: string) => void;
}) {
  const { t } = useLingui();
  return (
    <FieldSet className="gap-3 border-t pt-4">
      <FieldLegend variant="label">
        <Trans>Gmail push (optional)</Trans>
      </FieldLegend>
      <p className="-mt-2 text-sm text-muted-foreground">
        <Trans>
          Needed for inbound mail.{" "}
          <a
            href="https://console.cloud.google.com/cloudpubsub"
            target="_blank"
            rel="noreferrer"
            className="text-foreground underline underline-offset-2"
          >
            Open Pub/Sub
          </a>
        </Trans>
      </p>
      <TextField
        label={t`Topic`}
        placeholder="projects/my-project/topics/gmail"
        inputClassName="font-mono"
        value={topic}
        error={topicError}
        hint={t`A topic in the app's Google Cloud project.`}
        onChange={(event) => {
          onTopicChange(event.target.value);
        }}
      />
      <CopyField
        label={t`Publisher`}
        value={GMAIL_PUSH_PUBLISHER}
        hint={t`Give this account the Pub/Sub Publisher role on the topic.`}
      />
      {push == null ? (
        <p className="text-sm text-muted-foreground">
          <Trans>Save the app to get its push endpoint.</Trans>
        </p>
      ) : (
        <CopyField
          label={t`Push endpoint`}
          value={push.endpoint}
          hint={t`Add a push subscription to the topic with this endpoint and audience, and authentication on.`}
        />
      )}
      <TextField
        label={t`Push service account`}
        placeholder="name@my-project.iam.gserviceaccount.com"
        inputClassName="font-mono"
        value={serviceAccount}
        error={serviceAccountError}
        hint={t`The service account the subscription signs pushes with.`}
        onChange={(event) => {
          onServiceAccountChange(event.target.value);
        }}
      />
      {push == null || push.topic === null ? null : <PushStatus push={push} />}
    </FieldSet>
  );
}
