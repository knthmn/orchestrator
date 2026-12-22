import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";

import { InlineError } from "@/components/page/ListStates";
import { ResourceList, ResourceRow } from "@/components/page/ResourceRow";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import { orpc } from "@/lib/orpc";

export function CustomWebhooks() {
  const { t } = useLingui();
  const triggers = useQuery(orpc.triggers.list.queryOptions());
  const webhooks = (triggers.data?.triggers ?? []).filter(
    (trigger) => trigger.kind === "webhook",
  );
  if (!triggers.isError && webhooks.length === 0) return null;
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
      {webhooks.length === 0 ? null : (
        <Section title={<Trans>Custom webhooks</Trans>} count={webhooks.length}>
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
                  to: "/triggers/$triggerId",
                  params: { triggerId: webhook.id },
                }}
              />
            ))}
          </ResourceList>
        </Section>
      )}
    </>
  );
}
