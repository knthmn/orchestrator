import { createFileRoute, Navigate } from "@tanstack/react-router";

import { TriggerDetails } from "./-trigger/TriggerDetails";
import { TriggerLoader } from "./-trigger/TriggerLoader";

export const Route = createFileRoute("/_authenticated/triggers/$triggerId/")({
  component: TriggerPage,
});

function TriggerPage() {
  const { triggerId } = Route.useParams();
  return (
    <TriggerLoader key={triggerId} live triggerId={triggerId}>
      {(trigger) =>
        trigger.kind === "webhook" ? (
          <Navigate
            replace
            to="/settings/integrations/webhooks/$triggerId"
            params={{ triggerId }}
          />
        ) : (
          <TriggerDetails trigger={trigger} />
        )
      }
    </TriggerLoader>
  );
}
