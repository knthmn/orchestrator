import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";
import * as z from "zod";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { PageHeader } from "@/components/page/Page";

import { TriggerForm } from "../../../triggers/-trigger/TriggerForm";
import { TriggerLoader } from "../../../triggers/-trigger/TriggerLoader";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/$triggerId/edit",
)({
  staticData: { crumbs: staticCrumb(msg`Edit`) },
  validateSearch: z.object({
    addKey: z.boolean().optional().catch(undefined),
  }),
  component: EditWebhookPage,
});

function EditWebhookPage() {
  const { triggerId } = Route.useParams();
  const { addKey } = Route.useSearch();
  const navigate = useNavigate();
  const open = () => {
    void navigate({
      to: "/settings/integrations/webhooks/$triggerId",
      params: { triggerId },
    });
  };
  return (
    <TriggerLoader key={triggerId} triggerId={triggerId}>
      {(trigger) => {
        const name = trigger.name;
        if (trigger.owner !== null || trigger.kind !== "webhook")
          return (
            <Navigate
              replace
              to="/settings/integrations/webhooks/$triggerId"
              params={{ triggerId }}
            />
          );
        return (
          <>
            <PageHeader title={<Trans>Edit {name}</Trans>} />
            <TriggerForm
              trigger={trigger}
              kind="webhook"
              addKey={addKey === true}
              onSaved={open}
              onCancel={open}
            />
          </>
        );
      }}
    </TriggerLoader>
  );
}
