import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { PageHeader } from "@/components/page/Page";

import { TriggerForm } from "./-trigger/TriggerForm";
import { TriggerLoader } from "./-trigger/TriggerLoader";

export const Route = createFileRoute(
  "/_authenticated/triggers/$triggerId/edit",
)({
  staticData: { crumbs: staticCrumb(msg`Edit`) },
  component: EditTriggerPage,
});

function EditTriggerPage() {
  const { triggerId } = Route.useParams();
  const navigate = useNavigate();
  const open = () => {
    void navigate({ to: "/triggers/$triggerId", params: { triggerId } });
  };
  return (
    <TriggerLoader key={triggerId} triggerId={triggerId}>
      {(trigger) => {
        const name = trigger.name;
        if (trigger.owner !== null || trigger.kind === "webhook")
          return (
            <Navigate
              replace
              to="/triggers/$triggerId"
              params={{ triggerId }}
            />
          );
        return (
          <>
            <PageHeader title={<Trans>Edit {name}</Trans>} />
            <TriggerForm
              trigger={trigger}
              kind="schedule"
              onSaved={open}
              onCancel={open}
            />
          </>
        );
      }}
    </TriggerLoader>
  );
}
