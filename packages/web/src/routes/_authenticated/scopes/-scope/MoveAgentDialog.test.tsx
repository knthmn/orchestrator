import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  mockElementSize,
  ComponentTestingProvider,
} from "@/components/testUtils";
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
    integrations: { list: vi.fn() },
    scopes: { ownedObjects: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/settings/secrets">{children}</a>
  ),
}));

mockElementSize();

const { MoveAgentDialog } = await import("./MoveAgentDialog");

const WEB_ID = "00000000-0000-4000-8000-000000000002";
const API_ID = "00000000-0000-4000-8000-000000000003";

const scopes: ScopeDto[] = [
  { id: WEB_ID, slug: "web", name: "Web" },
  { id: API_ID, slug: "api", name: "Api" },
].map((scope) => ({
  ...scope,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
}));

const wes: AgentDto = {
  id: "00000000-0000-4000-8000-0000000000a1",
  address: "wes000",
  name: "Wes",
  createdByAgentId: null,
  tags: [],
  role: "",
  kind: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: WEB_ID,
  managesScope: false,
  administrator: false,
  administratorGrantedAt: null,
  administratorGrantedBy: null,
  archivedAt: null,
  createdAt: new Date(0),
};

function secret(
  key: string,
  recipients: { kind: "agent" | "scope"; id: string }[],
): SecretDto {
  return {
    id: `00000000-0000-4000-8000-${key.padStart(12, "0")}`,
    key,
    description: "",
    declaredBy: null,
    valueSetAt: null,
    grants: recipients.map((recipient, index) => ({
      id: `${key}-${String(index)}`,
      recipient: { ...recipient, name: recipient.id },
      isWebhook: false,
      agentCount: null,
      grantedBy: null,
      grantedAt: new Date(0),
    })),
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
  it("lets the user submit an empty destination and focuses the explained error", async () => {
    fake.client.secrets.list.mockResolvedValue({ secrets: [] });
    fake.client.triggers.list.mockResolvedValue({ triggers: [] });
    fake.client.integrations.list.mockResolvedValue({ integrations: [] });
    fake.client.scopes.ownedObjects.mockResolvedValue({
      objects: [],
      totals: [],
    });
    fake.client.agents.move.mockClear();
    renderWithProviders(
      <MoveAgentDialog
        agent={wes}
        scopes={scopes}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />,
    );
    const submit = screen.getByRole("button", { name: "Move agent" });
    await vi.waitFor(() => {
      expect(submit).toBeEnabled();
    });
    await userEvent.setup().click(submit);
    expect(screen.getByText("Choose a destination scope.")).toBeVisible();
    expect(screen.getByLabelText("Scope")).toHaveFocus();
    expect(fake.client.agents.move).not.toHaveBeenCalled();
  });

  it("identifies the source and explains a name collision in the destination", async () => {
    const user = userEvent.setup();
    fake.client.secrets.list.mockResolvedValue({ secrets: [] });
    fake.client.triggers.list.mockResolvedValue({ triggers: [] });
    fake.client.integrations.list.mockResolvedValue({ integrations: [] });
    fake.client.scopes.ownedObjects.mockResolvedValue({
      objects: [],
      totals: [],
    });
    fake.client.agents.move.mockRejectedValueOnce(
      new ORPCError("NAME_TAKEN", {
        defined: true,
        status: 409,
        data: { scope: "api", name: "Wes" },
      }),
    );
    renderWithProviders(
      <MoveAgentDialog
        agent={wes}
        scopes={scopes}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Move Wes @ Web");
    const picker = screen.getByLabelText("Scope");
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "Api" }));
    await user.click(screen.getByRole("button", { name: "Move agent" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An agent named Wes already exists in @api. Rename this agent before moving it.",
    );
    expect(picker).toHaveFocus();
    expect(picker).toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByText(/The agent could not be moved/)).toBeNull();
    expect(fake.client.agents.move).toHaveBeenCalledWith(
      { agentId: wes.id, scopeId: API_ID },
      expect.anything(),
    );
  });

  it("lists changes to secret and connection access, roles and ownership", async () => {
    const user = userEvent.setup();
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        secret("000a", []),
        secret("000b", [{ kind: "scope", id: WEB_ID }]),
        secret("000c", [{ kind: "agent", id: wes.id }]),
        secret("000d", [{ kind: "scope", id: API_ID }]),
      ],
    });
    const target = {
      agentId: wes.id,
      address: "wes000",
      name: "Wes",
      archived: false,
    };
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        {
          id: "00000000-0000-4000-8000-0000000000c1",
          name: "web-check",
          owner: target,
          targets: [target],
        },
        {
          id: "00000000-0000-4000-8000-0000000000c2",
          name: "web-report",
          owner: null,
          targets: [
            target,
            { ...target, agentId: "00000000-0000-4000-8000-0000000000a2" },
          ],
        },
      ] as TriggerDto[],
    });
    fake.client.integrations.list.mockResolvedValue({
      integrations: [
        {
          id: "i1",
          name: "GitHub",
          grants: [{ recipient: { kind: "scope", id: WEB_ID } }],
        },
        {
          id: "i2",
          name: "Notion",
          grants: [{ recipient: { kind: "scope", id: API_ID } }],
        },
        {
          id: "i3",
          name: "Wes mail",
          grants: [
            { recipient: { kind: "agent", id: wes.id } },
            { recipient: { kind: "scope", id: WEB_ID } },
          ],
        },
        {
          id: "i4",
          name: "Plane",
          grants: [
            { recipient: { kind: "agent", id: wes.id }, level: "native" },
            { recipient: { kind: "scope", id: API_ID }, level: "command" },
          ],
        },
      ],
    });
    fake.client.scopes.ownedObjects.mockResolvedValue({
      objects: [
        {
          integrationId: "i1",
          kind: "github",
          objectRef: "acme/web#12",
          agentId: wes.id,
          ownedAt: new Date(),
        },
      ],
      totals: [{ integrationId: "i1", total: 3 }],
    });
    renderWithProviders(
      <MoveAgentDialog
        agent={wes}
        scopes={scopes}
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />,
    );

    await user.click(screen.getByLabelText("Scope"));
    await screen.findByRole("option", { name: "Api" });
    expect(screen.queryByRole("option", { name: "Web" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "Api" }));
    expect(
      await screen.findByText(
        "Use of the secret 000b, granted to the old scope",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/secret 000a/)).toBeNull();
    expect(screen.getByRole("link", { name: "000c" })).toBeVisible();
    expect(screen.getByRole("link", { name: "000d" })).toBeVisible();
    expect(
      screen.getByText(
        "Keeps its triggers, which run with its own access: web-check.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("People's triggers keep waking it: web-report."),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Use of the connection GitHub, granted to the old scope",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Gains the connections granted to the new scope/),
    ).toContainElement(screen.getByRole("link", { name: "Notion" }));
    expect(
      screen.getByText(/Keeps the integration objects it owns/),
    ).toBeVisible();
    expect(
      screen.getByText("Owned objects: acme/web#12 and 2 more."),
    ).toBeVisible();
    expect(screen.queryByText("Manager role of the current scope")).toBeNull();
    expect(screen.getByText(/Keeps the connections/)).toContainElement(
      screen.getByRole("link", { name: "Wes mail" }),
    );
    expect(screen.getByText(/Gains command access to/)).toContainElement(
      within(screen.getByText(/Gains command access to/)).getByRole("link", {
        name: "Plane",
      }),
    );
    expect(screen.queryByText(/Use of the connection Wes mail/)).toBeNull();
  });
});
