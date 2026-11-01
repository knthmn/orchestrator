import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { getI18n } from "@/lib/lingui";
import { orpc } from "@/lib/orpc";

import { AgentPage } from "./-agent/AgentPage";
import { AgentPageStatus } from "./-agent/AgentPageStatus";

export const Route = createFileRoute("/_authenticated/agents/lead")({
  component: LeadPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Lead`) }] }),
});

function LeadPage() {
  const lead = useQuery(orpc.agents.lead.queryOptions());
  return lead.data === undefined ? (
    <AgentPageStatus failed={lead.isError} />
  ) : (
    <AgentPage agent={lead.data} />
  );
}
