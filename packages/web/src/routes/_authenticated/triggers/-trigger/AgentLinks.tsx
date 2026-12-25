import { Link } from "@tanstack/react-router";

import { AgentNameById } from "@/components/agent/AgentName";

export function AgentLink({ agentId }: { agentId: string }) {
  return (
    <Link
      to="/agents/$agentId"
      params={{ agentId }}
      className="underline-offset-4 hover:underline"
    >
      <AgentNameById agentId={agentId} className="align-baseline" />
    </Link>
  );
}

export function AgentLinks({ agentIds }: { agentIds: string[] }) {
  return (
    <ul className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1">
      {agentIds.map((agentId) => (
        <li key={agentId} className="min-w-0">
          <AgentLink agentId={agentId} />
        </li>
      ))}
    </ul>
  );
}
