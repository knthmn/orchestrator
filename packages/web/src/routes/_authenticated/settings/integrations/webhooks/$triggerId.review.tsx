import { msg } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { createFileRoute, Navigate, useNavigate } from "@tanstack/react-router";

import { staticCrumb } from "@/components/page/Breadcrumbs";
import { PageHeader } from "@/components/page/Page";
import { StateIndicator } from "@/components/page/StateIndicator";

import { AgentLink } from "../../../triggers/-trigger/AgentLinks";
import { TriggerForm } from "../../../triggers/-trigger/TriggerForm";
import { TriggerLoader } from "../../../triggers/-trigger/TriggerLoader";

export const Route = createFileRoute(
  "/_authenticated/settings/integrations/webhooks/$triggerId/review",
)({
  staticData: { crumbs: staticCrumb(msg`Review`) },
  component: ReviewWebhookPage,
});

function ReviewWebhookPage() {
  const { triggerId } = Route.useParams();
  const navigate = useNavigate();
  const open = () => {
    void navigate({
      to: "/settings/integrations/webhooks/$triggerId",
      params: { triggerId },
    });
  };
  return (
    <TriggerLoader key={triggerId} kind="webhook" triggerId={triggerId}>
      {(trigger) =>
        trigger.owner === null ? (
          <Navigate
            replace
            to="/settings/integrations/webhooks/$triggerId"
            params={{ triggerId }}
          />
        ) : (
          <>
            <PageHeader
              title={trigger.name}
              status={
                <StateIndicator state="attention">
                  <Trans>Not reviewed</Trans>
                </StateIndicator>
              }
            />
            <p className="text-sm text-muted-foreground">
              <Trans>
                <AgentLink agentId={trigger.owner.agentId} /> created this
                webhook. It keeps running while you review it. The address and
                history stay.
              </Trans>
            </p>
            <TriggerForm
              isTakeOver
              trigger={trigger}
              kind="webhook"
              onSaved={open}
              onCancel={open}
            />
          </>
        )
      }
    </TriggerLoader>
  );
}
