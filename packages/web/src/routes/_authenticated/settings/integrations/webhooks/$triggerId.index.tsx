import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
  forgetIssuedKey,
  readIssuedKey,
} from "../../../triggers/-trigger/issuedKeys";
import { TriggerDetails } from "../../../triggers/-trigger/TriggerDetails";
import { TriggerLoader } from "../../../triggers/-trigger/TriggerLoader";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/$triggerId/",
)({ component: WebhookPage });

function WebhookPage() {
  const { triggerId } = Route.useParams();
  return <Webhook key={triggerId} triggerId={triggerId} />;
}

function Webhook({ triggerId }: { triggerId: string }) {
  const [issuedKey] = useState(() => readIssuedKey(triggerId));
  useEffect(() => {
    forgetIssuedKey(triggerId);
  }, [triggerId]);
  return (
    <TriggerLoader live kind="webhook" triggerId={triggerId}>
      {(trigger) => <TriggerDetails trigger={trigger} issuedKey={issuedKey} />}
    </TriggerLoader>
  );
}
