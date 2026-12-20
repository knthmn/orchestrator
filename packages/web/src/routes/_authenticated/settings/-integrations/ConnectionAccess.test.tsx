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
    scopes: { list: vi.fn() },
    integrations: {
      history: vi.fn(),
      grant: vi.fn(),
      setLevel: vi.fn(),
      revoke: vi.fn(),
      setEventAgent: vi.fn(),
    },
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
const { EventAgentFact } = await import("./EventAgent");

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
  kind: "github",
  name: "Release",
  authMode: "token",
  grants: [] as IntegrationDto["grants"],
  eventAgent: null,
} as IntegrationDto;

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
  fake.client.scopes.list.mockResolvedValue({ scopes: [scope] });
  fake.client.agents.list.mockResolvedValue({
    agents: [agent(1, "Lead", scope.id)],
  });
  for (const mock of Object.values(fake.client.integrations))
    mock.mockReset().mockResolvedValue(undefined);
  fake.client.integrations.history.mockResolvedValue({
    events: [],
    hasMore: false,
  });
});

const granted: IntegrationDto = {
  ...integration,
  grants: [
    {
      id: "g1",
      recipient: { kind: "scope", id: scope.id, name: scope.name },
      level: "native",
      agentCount: 1,
      grantedBy: null,
      grantedAt: new Date(0),
    },
  ],
};

function showAccess(connection = granted, editable = true) {
  renderWithProviders(
    <ConnectionAccess
      integration={connection}
      scopes={[scope]}
      agents={[agent(1, "Lead", scope.id)]}
      editable={editable}
    />,
  );
  return userEvent.setup();
}

const actions = "Access actions for Team on Release";

async function chooseCommands(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
) {
  const access = within(dialog).getByLabelText("Access");
  expect(access).toHaveTextContent("Native tools");
  await user.click(access);
  await user.click(
    await screen.findByRole("option", { name: /^Native tools and commands/ }),
  );
  expect(
    within(dialog).getByText(/Commands receive the credential and can copy it/),
  ).toBeVisible();
}

describe("ConnectionAccess", () => {
  it("adds scope and agent access at the chosen level", async () => {
    const user = showAccess(integration);
    expect(
      screen.getByText("Nobody can use this connection yet."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add access" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Add access to Release",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Add access" }),
    );
    const picker = within(dialog).getByLabelText("Scopes and agents");
    expect(
      within(dialog).getByText("Choose at least one scope or agent."),
    ).toBeVisible();
    expect(picker).toHaveFocus();
    expect(fake.client.integrations.grant).not.toHaveBeenCalled();
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: /^Team/ }));
    await user.click(screen.getByRole("option", { name: "Lead in Team" }));
    expect(picker).toHaveTextContent("Lead in Team");
    await user.keyboard("{Escape}");
    await chooseCommands(user, dialog);
    await user.click(
      within(dialog).getByRole("button", { name: "Add access" }),
    );
    await waitFor(() => {
      expect(fake.client.integrations.grant.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        recipients: [
          { kind: "scope", id: scope.id },
          { kind: "agent", id: agent(1, "Lead", scope.id).id },
        ],
        level: "command",
      });
    });
  });

  it("resolves recipients and grant actors by ID in history and confirmations", async () => {
    const lead = agent(1, "Lead", scope.id);
    const recipient = { kind: "agent" as const, id: lead.id, name: "Old name" };
    const actor = { ...recipient, address: lead.address };
    fake.client.integrations.history.mockResolvedValue({
      events: [
        {
          id: "entry",
          recipient,
          actor,
          level: "native",
          change: "granted",
          createdAt: new Date(0),
        },
      ],
      hasMore: false,
    });
    const user = showAccess({
      ...granted,
      grants: granted.grants.map((grant) => ({
        ...grant,
        recipient,
        grantedBy: actor,
      })),
    });
    await waitFor(() => {
      expect(screen.getByText(/Granted to/)).toHaveTextContent(
        "Granted to Lead in Team with native tools",
      );
    });
    expect(screen.getByText(/Granted to/).closest("li")?.textContent).toMatch(
      /Lead in Team.*Lead in Team/,
    );
    expect(screen.queryByText(/Old name/)).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: "Access actions for Lead in Team on Release",
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Revoke access" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Revoke access for Lead in Team?");
    expect(dialog).toHaveTextContent("Lead in Team can no longer use Release");
  });

  it("changes the level of an existing grant", async () => {
    const user = showAccess();
    await user.click(screen.getByRole("button", { name: actions }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Change level" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Change level for Team",
    });
    const save = within(dialog).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await chooseCommands(user, dialog);
    await user.click(save);
    await waitFor(() => {
      expect(fake.client.integrations.setLevel.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        grantId: "g1",
        level: "command",
      });
    });
  });

  it("revokes a grant only after confirmation", async () => {
    const user = showAccess();
    await user.click(screen.getByRole("button", { name: actions }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Revoke access" }),
    );
    const confirm = await screen.findByRole("alertdialog", {
      name: "Revoke access for Team?",
    });
    expect(fake.client.integrations.revoke).not.toHaveBeenCalled();
    await user.click(
      within(confirm).getByRole("button", { name: "Revoke access" }),
    );
    await waitFor(() => {
      expect(fake.client.integrations.revoke.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        grantId: "g1",
      });
    });
  });

  it("shows grants without edit controls when read-only", () => {
    showAccess(granted, false);
    expect(screen.getByText("Native tools")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add access" })).toBeNull();
    expect(screen.queryByRole("button", { name: actions })).toBeNull();
  });

  it("offers only revocation for kinds without commands", async () => {
    const user = showAccess({ ...granted, kind: "fake" });
    await user.click(screen.getByRole("button", { name: actions }));
    expect(
      await screen.findByRole("menuitem", { name: "Revoke access" }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Change level" })).toBeNull();
  });
});

describe("EventAgentFact", () => {
  it("offers active agents across scopes and saves the choice", async () => {
    const user = userEvent.setup();
    const other = {
      ...scope,
      id: "00000000-0000-4000-8000-000000000009",
      name: "Other",
      slug: "other",
    };
    const elsewhere = agent(2, "Elsewhere", other.id);
    fake.client.agents.list.mockResolvedValue({
      agents: [
        agent(1, "Lead", scope.id),
        elsewhere,
        { ...agent(3, "Retired", scope.id), archivedAt: new Date(0) },
      ],
      unread: [],
      machines: [],
      activity: [],
    });
    renderWithProviders(
      <EventAgentFact integration={integration} scopes={[scope, other]} />,
    );
    expect(screen.getByText("None")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Event agent for Release",
    });
    await user.click(within(dialog).getByLabelText("Agent"));
    expect(
      await screen.findByRole("option", { name: "Lead in Team" }),
    ).toBeVisible();
    expect(screen.queryByRole("option", { name: /Retired/ })).toBeNull();
    await user.click(
      screen.getByRole("option", { name: "Elsewhere in Other" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.setEventAgent.mock.calls[0]?.[0]).toEqual(
        { integrationId: "i1", agentId: elsewhere.id },
      );
    });
  });

  it("links the current event agent and can remove it", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockResolvedValue({
      agents: [agent(1, "Lead", scope.id)],
      unread: [],
      machines: [],
      activity: [],
    });
    const lead = agent(1, "Lead", scope.id);
    renderWithProviders(
      <EventAgentFact
        integration={{
          ...integration,
          eventAgent: { id: lead.id, name: "Lead", archived: false },
        }}
        scopes={[scope]}
      />,
    );
    expect(
      (await screen.findByTitle("Lead in Team")).closest("a"),
    ).toHaveAttribute("href", `/agents/${lead.id}`);
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.click(
      await screen.findByRole("button", { name: "Remove event agent" }),
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.setEventAgent.mock.calls[0]?.[0]).toEqual(
        { integrationId: "i1", agentId: null },
      );
    });
  });

  it("shows the level of each grant event and pages older history", async () => {
    const event = (n: number, change: "granted" | "revoked") => ({
      id: `00000000-0000-4000-8000-00000000000${n}`,
      recipient: { kind: "scope" as const, id: scope.id, name: "Team" },
      change,
      level: "command",
      actor: { kind: "person" as const, id: "user-1", name: "Kent" },
      createdAt: new Date(0),
    });
    fake.client.integrations.history
      .mockResolvedValueOnce({ events: [event(1, "revoked")], hasMore: true })
      .mockResolvedValueOnce({ events: [event(2, "granted")], hasMore: false });
    const user = showAccess();
    expect(
      await screen.findByText(
        "Revoked native tools and commands from the scope Team",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Older" }));
    expect(
      await screen.findByText(
        "Granted to the scope Team with native tools and commands",
      ),
    ).toBeVisible();
    expect(fake.client.integrations.history.mock.calls[1]?.[0]).toEqual({
      integrationId: "i1",
      page: 1,
    });
    expect(screen.getByRole("button", { name: "Newer" })).toBeVisible();
  });
});
