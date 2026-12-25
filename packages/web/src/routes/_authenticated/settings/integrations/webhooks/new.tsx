import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { PageHeader } from "@/components/page/Page";

import { TriggerForm } from "../../../triggers/-trigger/TriggerForm";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/new",
)({
  staticData: { crumbs: staticCrumb(msg`New webhook`) },
  component: NewWebhookPage,
});

function NewWebhookPage() {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title={<Trans>New webhook</Trans>} />
      <TriggerForm
        kind="webhook"
        onSaved={(webhook) => {
          void navigate({
            to: "/settings/integrations/webhooks/$triggerId",
            params: { triggerId: webhook.id },
          });
        }}
        onCancel={() => {
          void navigate({ to: "/settings/integrations/webhooks" });
        }}
      />
    </>
  );
}
