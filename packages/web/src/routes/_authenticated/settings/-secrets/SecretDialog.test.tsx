import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { POOL_IDS } from "@/testModelPools";

mockElementSize();

const fake = vi.hoisted(() => ({
  client: {
    secrets: { list: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { SecretDialog } = await import("./SecretDialog");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";
const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: WEB_ID,
    parentId: ROOT_ID,
    slug: "web",
    name: "Web",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(),
  },
];

const ann = agent("00000000-0000-4000-8000-0000000000a1", "Ann");
const bob = agent("00000000-0000-4000-8000-0000000000b2", "Bob");
const wes = agent("00000000-0000-4000-8000-0000000000c3", "Wes", WEB_ID);

function agent(id: string, name: string, scopeId = ROOT_ID): AgentDto {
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

const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000001",
  scopeId: "00000000-0000-4000-8000-000000000001",
  key: "github",
  description: "GitHub token",
  valueSetAt: null,
  agentIds: [ann.id],
  grants: [],
  triggerNames: [],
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

beforeEach(() => {
  fake.client.secrets.update.mockReset();
  fake.client.secrets.update.mockResolvedValue(secret);
  fake.client.secrets.create.mockReset();
  fake.client.secrets.create.mockResolvedValue(secret);
});

describe("SecretDialog", () => {
  it("sends only the grants the user changed", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithProviders(
      <SecretDialog
        secret={secret}
        agents={[ann, bob]}
        scopes={scopes}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
    );

    await user.clear(screen.getByLabelText("Description"));
    await user.type(screen.getByLabelText("Description"), "Token");
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith("github");
    });
    expect(fake.client.secrets.update.mock.calls[0]?.[0]).toEqual({
      secretId: secret.id,
      description: "Token",
      grant: [],
      revoke: [],
    });

    await toggleAgent(user, "Bob");
    await toggleAgent(user, "Ann");
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(fake.client.secrets.update).toHaveBeenCalledTimes(2);
    });
    expect(fake.client.secrets.update.mock.calls[1]?.[0]).toMatchObject({
      grant: [bob.id],
      revoke: [ann.id],
    });
  });

  it("shows grant provenance and previews recursive removal without removing independent access", async () => {
    const user = userEvent.setup();
    const provenance = {
      grantedByAgentId: null,
      grantedByUserId: "alex",
      grantedByName: "Alex",
      grantedAt: new Date("2026-12-01T12:00:00Z"),
      delegated: false,
    };
    const grants = [
      { ...provenance, id: "one", agentId: ann.id },
      {
        ...provenance,
        id: "two",
        agentId: bob.id,
        grantedByAgentId: ann.id,
        grantedByUserId: null,
        delegated: true,
      },
      { ...provenance, id: "three", agentId: bob.id },
    ];
    renderWithProviders(
      <SecretDialog
        secret={{ ...secret, agentIds: [ann.id, bob.id], grants }}
        agents={[ann, bob]}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/Granted by/)).toHaveLength(3);
    expect(screen.getByText("Passed on: 1 grant")).toBeInTheDocument();
    await toggleAgent(user, "Ann");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saving also removes 1 passed-on grant.",
    );
    expect(
      screen.getByRole("combobox", { name: "Agents that can use it: Bob" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(fake.client.secrets.update).toHaveBeenCalled();
    });
    expect(fake.client.secrets.update.mock.calls[0]?.[0]).toMatchObject({
      revoke: [ann.id],
      grant: [],
    });
  });

  it("creates a secret in a scope and offers only the agents in it", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithProviders(
      <SecretDialog
        agents={[ann, wes]}
        scopes={scopes}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
    );

    await toggleAgent(user, "Ann");
    await chooseOption(user, screen.getByLabelText("Scope"), "Web");
    await user.click(
      screen.getByRole("combobox", { name: /Agents that can use it/ }),
    );
    expect(
      screen.queryByRole("option", { name: "Ann, Organization" }),
    ).toBeNull();
    await user.click(await screen.findByRole("option", { name: "Wes, Web" }));
    await user.keyboard("{Escape}");
    await user.type(screen.getByLabelText("Key"), "github");
    await user.click(screen.getByRole("button", { name: "Create secret" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(fake.client.secrets.create.mock.calls[0]?.[0]).toEqual({
      scopeId: WEB_ID,
      key: "github",
      description: "",
      agentIds: [wes.id],
    });
  });
});

async function toggleAgent(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(
    screen.getByRole("combobox", { name: /Agents that can use it/ }),
  );
  await user.click(
    await screen.findByRole("option", { name: `${name}, Organization` }),
  );
  await user.keyboard("{Escape}");
}
