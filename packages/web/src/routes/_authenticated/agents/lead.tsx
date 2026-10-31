import { msg } from "@lingui/core/macro";
import { createFileRoute } from "@tanstack/react-router";

import { AgentChat } from "@/components/agent-chat/AgentChat";
import { authClient } from "@/lib/authClient";
import { getI18n } from "@/lib/lingui";

export const Route = createFileRoute("/_authenticated/agents/lead")({
  component: LeadChatPage,
  head: () => ({ meta: [{ title: getI18n()._(msg`Lead`) }] }),
});

function LeadChatPage() {
  const { data: authState } = authClient.useSession();
  return <AgentChat agent="lead" userId={authState?.user.id ?? ""} />;
}
