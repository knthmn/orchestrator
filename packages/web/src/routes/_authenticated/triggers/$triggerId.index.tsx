import { createFileRoute } from "@tanstack/react-router";

import { TriggerDetails } from "./-trigger/TriggerDetails";
import { TriggerLoader } from "./-trigger/TriggerLoader";

export const Route = createFileRoute("/_authenticated/triggers/$triggerId/")({
  component: TriggerPage,
});

function TriggerPage() {
  const { triggerId } = Route.useParams();
  return (
    <TriggerLoader key={triggerId} live kind="schedule" triggerId={triggerId}>
      {(trigger) => <TriggerDetails trigger={trigger} />}
    </TriggerLoader>
  );
}
