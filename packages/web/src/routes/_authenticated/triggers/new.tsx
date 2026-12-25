import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { Page, PageHeader } from "@/components/page/Page";

import { TriggerForm } from "./-trigger/TriggerForm";

export const Route = createFileRoute("/_authenticated/triggers/new")({
  staticData: { crumbs: staticCrumb(msg`New trigger`) },
  component: NewTriggerPage,
});

function NewTriggerPage() {
  const navigate = useNavigate();
  return (
    <Page>
      <PageHeader title={<Trans>New trigger</Trans>} />
      <TriggerForm
        kind="schedule"
        onSaved={(trigger) => {
          void navigate({
            to: "/triggers/$triggerId",
            params: { triggerId: trigger.id },
          });
        }}
        onCancel={() => {
          void navigate({ to: "/triggers" });
        }}
      />
    </Page>
  );
}
