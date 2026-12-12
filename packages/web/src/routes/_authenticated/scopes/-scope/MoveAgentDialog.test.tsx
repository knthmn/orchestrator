import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { POOL_IDS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn(), move: vi.fn() },
    secrets: { list: vi.fn() },
    triggers: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { MoveAgentDialog } = await import("./MoveAgentDialog");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";
const API_ID = "00000000-0000-4000-8000-000000000003";

const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    instructions: "",
    color: "gray",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
  {
    id: WEB_ID,
    parentId: ROOT_ID,
    slug: "web",
    name: "Web",
    instructions: "",
    color: "gray",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
  {
    id: API_ID,
    parentId: ROOT_ID,
    slug: "api",
    name: "Api",
    instructions: "",
    color: "gray",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
];

const wes: AgentDto = {
  id: "00000000-0000-4000-8000-0000000000a1",
  address: "wes000",
  name: "Wes",
  role: "",
  icon: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: WEB_ID,
  managesScope: false,
  archivedAt: null,
  createdAt: new Date(0),
};

function secret(key: string, scopeId: string): SecretDto {
  return {
    id: `00000000-0000-4000-8000-${key.padStart(12, "0")}`,
    scopeId,
    key,
    description: "",
    valueSetAt: null,
    agentIds: [wes.id],
    grants: [],
    triggerNames: [],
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

describe("MoveAgentDialog", () => {
  it("lists the grants and trigger targets the move removes", async () => {
    const user = userEvent.setup();
    fake.client.secrets.list.mockResolvedValue({
      secrets: [secret("000a", ROOT_ID), secret("000b", WEB_ID)],
    });
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        {
          id: "00000000-0000-4000-8000-0000000000c1",
          name: "web-check",
          scopeId: WEB_ID,
          targets: [
            {
              agentId: wes.id,
              address: "wes000",
              name: "Wes",
              archived: false,
            },
          ],
        },
        {
          id: "00000000-0000-4000-8000-0000000000c2",
          name: "org-check",
          scopeId: ROOT_ID,
          targets: [
            {
              agentId: wes.id,
              address: "wes000",
              name: "Wes",
              archived: false,
            },
          ],
        },
      ] as TriggerDto[],
    });
    renderWithProviders(
      <MoveAgentDialog
        agent={wes}
        scopes={scopes}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />,
    );

    await chooseOption(user, screen.getByLabelText("Scope"), "Api");
    expect(await screen.findByText("Grant of the secret 000b")).toBeVisible();
    expect(
      screen.getByText("Target of the trigger web-check, which is then paused"),
    ).toBeVisible();
    expect(screen.queryByText("Grant of the secret 000a")).toBeNull();
    expect(screen.queryByText(/org-check/)).toBeNull();
  });
});
