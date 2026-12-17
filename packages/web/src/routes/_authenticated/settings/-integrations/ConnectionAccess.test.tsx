import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { POOL_IDS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    integrations: { update: vi.fn(), setFallbackAgent: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { agentId: string };
  }) => <a href={`/agents/${params.agentId}`}>{children}</a>,
}));

mockElementSize();

const { ConnectionAccess } = await import("./ConnectionAccess");
const { FallbackAgentFact } = await import("./FallbackAgent");

const scope: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "team",
  name: "Team",
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
};

const integration = {
  id: "i1",
  scopeId: scope.id,
  kind: "github",
  name: "Release",
  authMode: "token",
  commandGrants: [],
  agent: null,
  fallbackAgent: null,
} as unknown as IntegrationDto;

function agent(n: number, name: string, scopeId: string): AgentDto {
  return {
    id: `00000000-0000-4000-8000-0000000000a${String(n)}`,
    address: `agent${String(n)}`,
    name,
    role: "",
    kind: "build",
    tags: [],
    createdByAgentId: null,
    instructions: "",
    poolId: POOL_IDS.medium,
    viewLevel: "team",
    scopeId,
    managesScope: false,
    administrator: false,
    administratorGrantedAt: null,
    administratorGrantedBy: null,
    archivedAt: null,
    createdAt: new Date(0),
  };
}

function renderWithProviders(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{node}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fake.client.integrations.update.mockReset().mockResolvedValue(integration);
  fake.client.integrations.setFallbackAgent
    .mockReset()
    .mockResolvedValue(integration);
});

describe("ConnectionAccess", () => {
  it("grants command access to its own scope only", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ConnectionAccess integration={integration} scope={scope} />,
    );
    expect(screen.getByText("Every agent of Team")).toBeVisible();
    expect(screen.getByText("Not granted")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Grant" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Grant command access",
    });
    expect(
      within(dialog).getByText(
        "Agents of Team can run commands as this connection.",
      ),
    ).toBeVisible();
    await user.click(
      within(dialog).getByRole("button", { name: "Grant access" }),
    );
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        commandGrants: [{ scopeId: scope.id }],
      });
    });
  });

  it("revokes a granted command access", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ConnectionAccess
        integration={{ ...integration, commandGrants: [{ scopeId: scope.id }] }}
        scope={scope}
      />,
    );
    expect(screen.getByText("Granted")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    await user.click(
      await screen.findByRole("button", { name: "Revoke access" }),
    );
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        commandGrants: [],
      });
    });
  });
});

describe("FallbackAgentFact", () => {
  it("offers only active agents of the scope and saves the choice", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockResolvedValue({
      agents: [
        agent(1, "Lead", scope.id),
        agent(2, "Elsewhere", "00000000-0000-4000-8000-000000000009"),
        { ...agent(3, "Retired", scope.id), archivedAt: new Date(0) },
      ],
      unread: [],
      machines: [],
      activity: [],
    });
    renderWithProviders(
      <FallbackAgentFact integration={integration} scope={scope} />,
    );
    expect(screen.getByText("None")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Fallback agent for Release",
    });
    await user.click(within(dialog).getByLabelText("Agent"));
    expect(
      await screen.findByRole("option", { name: "Lead, Team" }),
    ).toBeVisible();
    expect(screen.queryByRole("option", { name: /Elsewhere/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Retired/ })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Lead, Team" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(
        fake.client.integrations.setFallbackAgent.mock.calls[0]?.[0],
      ).toEqual({ integrationId: "i1", agentId: agent(1, "", "").id });
    });
  });

  it("links the current fallback agent and can remove it", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockResolvedValue({
      agents: [agent(1, "Lead", scope.id)],
      unread: [],
      machines: [],
      activity: [],
    });
    const lead = agent(1, "Lead", scope.id);
    renderWithProviders(
      <FallbackAgentFact
        integration={{
          ...integration,
          fallbackAgent: { id: lead.id, name: "Lead", archived: false },
        }}
        scope={scope}
      />,
    );
    expect(screen.getByRole("link", { name: "Lead" })).toHaveAttribute(
      "href",
      `/agents/${lead.id}`,
    );
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.click(
      await screen.findByRole("button", { name: "Remove fallback agent" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(
        fake.client.integrations.setFallbackAgent.mock.calls[0]?.[0],
      ).toEqual({ integrationId: "i1", agentId: null });
    });
  });
});
