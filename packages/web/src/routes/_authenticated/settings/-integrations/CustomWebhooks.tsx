import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";

import { InlineError } from "@/components/page/ListStates";
import { ResourceList, ResourceRow } from "@/components/page/ResourceRow";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { buttonVariants } from "@/components/ui/button";
import { orpc } from "@/lib/orpc";

export function CustomWebhooks() {
  const { t } = useLingui();
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const webhooks = (triggers.data?.triggers ?? []).filter(
    (trigger) => trigger.kind === "webhook",
  );
  return (
    <>
      {triggers.isError ? (
        <InlineError
          message={
            triggers.data === undefined
              ? t`The custom webhooks could not be loaded.`
              : t`The custom webhooks could not be refreshed.`
          }
          onRetry={() => {
            void triggers.refetch();
          }}
          isRetrying={triggers.isFetching}
        />
      ) : null}
      <Section
        title={<Trans>Custom webhooks</Trans>}
        count={triggers.data === undefined ? undefined : webhooks.length}
        action={
          <Link
            to="/settings/integrations/webhooks/new"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <PlusIcon aria-hidden />
            <Trans>New webhook</Trans>
          </Link>
        }
      >
        {triggers.data !== undefined && webhooks.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <Trans>No custom webhooks yet.</Trans>
          </p>
        ) : null}
        {webhooks.length === 0 ? null : (
          <ResourceList>
            {webhooks.map((webhook) => (
              <ResourceRow
                key={webhook.id}
                label={webhook.name}
                summary={
                  <span className="flex flex-wrap items-center gap-2">
                    {webhook.targets.map((target) => target.name).join(", ")}
                    {webhook.paused ? (
                      <StateIndicator state="quiet">
                        <Trans>Paused</Trans>
                      </StateIndicator>
                    ) : null}
                    {webhook.failing ? (
                      <StateIndicator state="failed">
                        <Trans>Failing</Trans>
                      </StateIndicator>
                    ) : null}
                  </span>
                }
                link={{
                  to: "/settings/integrations/webhooks/$triggerId",
                  params: { triggerId: webhook.id },
                }}
              />
            ))}
          </ResourceList>
        )}
      </Section>
    </>
  );
}
