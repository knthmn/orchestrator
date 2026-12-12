import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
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
    secrets: { list: vi.fn(), move: vi.fn() },
    triggers: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { MoveSecretDialog } = await import("./MoveSecretDialog");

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
    color: "gray" as const,
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: WEB_ID,
    parentId: ROOT_ID,
    slug: "web",
    name: "Web",
    instructions: "",
    color: "gray" as const,
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: API_ID,
    parentId: ROOT_ID,
    slug: "api",
    name: "Api",
    instructions: "",
    color: "gray" as const,
    defaultAgentId: null,
    createdAt: new Date(),
  },
];

function agent(id: string, name: string, scopeId: string): AgentDto {
  return {
    id,
    name,
    address: name.toLowerCase().padEnd(6, "0"),
    role: "",
    icon: "general",
    instructions: "",
    poolId: POOL_IDS.medium,
    viewLevel: "team",
    scopeId,
    managesScope: false,
    archivedAt: null,
    createdAt: new Date(),
  };
}

const wes = agent("00000000-0000-4000-8000-0000000000a1", "Wes", WEB_ID);
const amy = agent("00000000-0000-4000-8000-0000000000a2", "Amy", API_ID);

const triggers = [
  {
    id: "00000000-0000-4000-8000-0000000000b1",
    name: "api-check",
    scopeId: API_ID,
  },
  {
    id: "00000000-0000-4000-8000-0000000000b2",
    name: "web-check",
    scopeId: WEB_ID,
  },
] as TriggerDto[];

const secret: SecretDto = {
  id: "00000000-0000-4000-8000-0000000000c1",
  scopeId: ROOT_ID,
  key: "github",
  description: "",
  valueSetAt: null,
  agentIds: [wes.id, amy.id],
  grants: [],
  triggerNames: ["api-check", "web-check"],
  createdAt: new Date(),
};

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

describe("MoveSecretDialog", () => {
  it("previews passed-on losses inside the destination scope", async () => {
    const user = userEvent.setup();
    const nested = {
      color: "gray" as const,
      defaultAgentId: null,
      createdAt: new Date(),
      id: "00000000-0000-4000-8000-000000000004",
      parentId: WEB_ID,
      slug: "nested",
      name: "Nested",
      instructions: "",
    };
    const worker = agent(
      "00000000-0000-4000-8000-0000000000a3",
      "Worker",
      nested.id,
    );
    const direct = {
      id: "00000000-0000-4000-8000-0000000000d1",
      agentId: wes.id,
      grantedByAgentId: null,
      grantedByUserId: null,
      grantedByName: null,
      grantedAt: null,
      delegated: false,
    };
    const passed = {
      ...direct,
      id: "00000000-0000-4000-8000-0000000000d2",
      agentId: worker.id,
      grantedByAgentId: wes.id,
      delegated: true,
    };
    renderWithProviders(
      <MoveSecretDialog
        secret={{
          ...secret,
          agentIds: [wes.id, worker.id],
          grants: [direct, passed],
          triggerNames: [],
        }}
        scopes={[...scopes, nested]}
        agents={[wes, worker]}
        triggers={[]}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />,
    );
    await chooseOption(user, screen.getByLabelText("Scope"), "Web / Nested");
    expect(screen.getByText("Agent Wes")).toBeVisible();
    expect(screen.getByText("Agent Worker")).toBeVisible();
    expect(
      screen.getByText("The move also removes 1 passed-on grant."),
    ).toBeVisible();
  });

  it("lists the grants the move removes and moves the secret", async () => {
    const user = userEvent.setup();
    const onMoved = vi.fn();
    fake.client.secrets.move.mockResolvedValue({ ...secret, scopeId: WEB_ID });
    renderWithProviders(
      <MoveSecretDialog
        secret={secret}
        scopes={scopes}
        agents={[wes, amy]}
        triggers={triggers}
        onClose={vi.fn()}
        onMoved={onMoved}
      />,
    );

    expect(screen.queryByText(/removes these grants/)).toBeNull();
    await chooseOption(user, screen.getByLabelText("Scope"), "Web");
    expect(screen.getByText("Agent Amy")).toBeVisible();
    expect(screen.getByText("Trigger api-check")).toBeVisible();
    expect(screen.queryByText("Agent Wes")).toBeNull();
    expect(screen.queryByText("Trigger web-check")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Move secret" }));
    await waitFor(() => {
      expect(onMoved).toHaveBeenCalledWith("github", "Web");
    });
    expect(fake.client.secrets.move.mock.calls[0]?.[0]).toEqual({
      secretId: secret.id,
      scopeId: WEB_ID,
    });
  });
});
