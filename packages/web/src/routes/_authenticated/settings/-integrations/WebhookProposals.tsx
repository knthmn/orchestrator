import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { useAgentLabels } from "@/components/agent/AgentName";
import { TableFooter } from "@/components/page/DataTable";
import { clampPage } from "@/components/page/listSearch";
import { InlineError } from "@/components/page/ListStates";
import { ListSearch } from "@/components/page/ListToolbar";
import { ResourceList, ResourceRow } from "@/components/page/ResourceRow";
import { Section } from "@/components/page/Section";
import { StateIndicator } from "@/components/page/StateIndicator";
import type { WebhookToReviewDto } from "@/definitions/webhookProposal.defn";
import { orpc } from "@/lib/orpc";

const PAGE_SIZE = 10;

export function WebhookProposals() {
  const { t } = useLingui();
  const { label } = useAgentLabels();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const query = useQuery(orpc.webhookProposals.list.queryOptions());
  const webhooks = query.data?.webhooks ?? [];
  if (!query.isError && webhooks.length === 0) return null;
  const isLarge = webhooks.length > PAGE_SIZE;
  const needle = isLarge ? search.trim().toLocaleLowerCase() : "";
  const matches = webhooks.filter(({ name, agentId }) =>
    `${name} ${agentId === null ? "" : label(agentId)}`
      .toLocaleLowerCase()
      .includes(needle),
  );
  const current = clampPage(page, matches.length, PAGE_SIZE);
  const visible = matches.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  return (
    <>
      {query.isError ? (
        <InlineError
          message={t`The webhooks to review could not be loaded.`}
          onRetry={() => {
            void query.refetch();
          }}
          isRetrying={query.isFetching}
        />
      ) : null}
      {webhooks.length === 0 ? null : (
        <Section
          title={<Trans>Webhooks to review</Trans>}
          count={webhooks.length}
        >
          <div className="space-y-3">
            {isLarge ? (
              <ListSearch
                value={search}
                label={t`Search webhooks to review`}
                placeholder={t`Search webhooks and agents`}
                onChange={(value) => {
                  setSearch(value);
                  setPage(1);
                }}
              />
            ) : null}
            {visible.length === 0 ? (
              <p className="border-y py-6 text-sm text-muted-foreground">
                <Trans>No webhook matches the search.</Trans>
              </p>
            ) : (
              <ResourceList>
                {visible.map((webhook) => (
                  <ResourceRow
                    key={webhook.webhookId}
                    label={webhook.name}
                    summary={
                      <span className="flex flex-wrap items-center gap-2">
                        {webhook.agentId === null
                          ? null
                          : label(webhook.agentId)}
                        <StateIndicator state="attention">
                          <ReviewState state={webhook.state} />
                        </StateIndicator>
                      </span>
                    }
                    link={{
                      to: "/settings/integrations/webhooks/$triggerId",
                      params: { triggerId: webhook.webhookId },
                    }}
                  />
                ))}
              </ResourceList>
            )}
            {matches.length > PAGE_SIZE ? (
              <TableFooter
                page={current}
                pageSize={PAGE_SIZE}
                total={matches.length}
                onPage={setPage}
              />
            ) : null}
          </div>
        </Section>
      )}
    </>
  );
}

function ReviewState({ state }: { state: WebhookToReviewDto["state"] }) {
  switch (state) {
    case "proposed":
      return <Trans>Proposed</Trans>;
    case "change":
      return <Trans>Change to review</Trans>;
    case "outdated":
      return <Trans>Outdated change</Trans>;
    case "unreviewed":
      return <Trans>Not reviewed</Trans>;
  }
}
