import { ORPCError } from "@orpc/client";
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
import type {
  ExternalIdentityDto,
  IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import type { ConnectionAttention } from "./connectionAttention";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
    integrations: {
      list: vi.fn(),
      identities: vi.fn(),
      recentAccounts: vi.fn(),
      addIdentity: vi.fn(),
      removeIdentity: vi.fn(),
    },
    oauth: { identityApps: vi.fn(), startIdentityLink: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params: { agentId?: string; scope?: string; integrationId?: string };
  }) => (
    <a
      href={to
        .replace("$integrationId", params.integrationId ?? "")
        .replace("$agentId", params.agentId ?? "")
        .replace("$scope", params.scope ?? "")}
    >
      {children}
    </a>
  ),
}));

const { PeopleList } = await import("./PeopleList");
const { IntegrationList } = await import("./IntegrationList");

function renderWithProviders(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrap = (content: ReactNode) => (
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{content}</ComponentTestingProvider>
    </QueryClientProvider>
  );
  const result = render(wrap(node));
  return {
    ...result,
    queryClient,
    rerenderNode: (content: ReactNode) => {
      result.rerender(wrap(content));
    },
  };
}

beforeEach(() => {
  fake.client.scopes.list.mockResolvedValue({ scopes });
  fake.client.agents.list.mockResolvedValue({
    agents: [
      { id: "agent-1", name: "Manager", scopeId: TEAM_ID },
      { id: "a1", name: "Lead", scopeId: TEAM_ID },
      { id: "a2", name: "Ann", scopeId: ROOT_ID },
    ],
  });
  for (const mock of Object.values(fake.client.integrations)) mock.mockReset();
  fake.client.oauth.identityApps.mockResolvedValue({});
  fake.client.integrations.recentAccounts.mockResolvedValue({
    accounts: [],
    windowDays: 30,
    messageLimit: 500,
  });
});

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const TEAM_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  { id: ROOT_ID, slug: "general", name: "General" },
  { id: TEAM_ID, slug: "team", name: "Team" },
].map((scope) => ({
  ...scope,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(),
}));

const teamGrant: IntegrationDto["grants"][number] = {
  id: "team-grant",
  recipient: { kind: "scope", id: TEAM_ID, name: "Team" },
  level: "native",
  agentCount: 2,
  grantedAt: new Date(0),
  grantedBy: null,
};
const agentGrant: IntegrationDto["grants"][number] = {
  ...teamGrant,
  id: "agent-grant",
  recipient: { kind: "agent", id: "a2", name: "Ann" },
  agentCount: null,
};

const integration: IntegrationDto = {
  id: "i1",
  kind: "fake",
  kindName: "Fake",
  name: "Fake connection",
  authMode: "token",
  grants: [teamGrant],
  eventAgent: null,
  credential: { valueSet: true },
  credentialDescription: "Token of the fake service",
  signingSecret: null,
  signingSecretDescription: null,
  signingSecretIgnoredAt: null,
  connectedAccount: null,
  serviceHost: null,
  allowUnknownSenders: false,
  configFields: [],
  hasConfigChanges: false,
  configRevision: "revision-1",
  handlers: [
    {
      name: "events",
      type: "webhook",
      purpose: "Events from the fake service",
      triggerId: "t1",
      webhookUrl: "https://app.test/api/webhooks/abc",
      paused: false,
      lastRunAt: null,
      lastRunStatus: null,
      lastEventRejected: false,
    },
  ],
  tools: [{ name: "fake_post", description: "Post a comment." }],
  account: null,
  createdAt: new Date(),
};

mockElementSize();

describe("IntegrationList", () => {
  it("filters to the chosen scope and marks missing credentials for attention", () => {
    renderWithProviders(
      <IntegrationList
        scopeIds={new Set([TEAM_ID])}
        integrations={[
          { ...integration, credential: null },
          {
            ...integration,
            id: "i2",
            name: "Root connection",
            grants: [
              {
                ...teamGrant,
                recipient: { kind: "scope", id: ROOT_ID, name: "General" },
              },
            ],
          },
        ]}
        scopes={scopes}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("link", { name: /Fake connection/ }),
    ).toHaveAttribute("href", "/settings/integrations/i1");
    expect(screen.queryByRole("link", { name: /Root connection/ })).toBeNull();
    expect(
      screen.getByText("Needs credential").closest(".text-attention"),
    ).toBeVisible();
  });
  it("shows the connected account and access instead of the event agent", async () => {
    renderWithProviders(
      <IntegrationList
        integrations={[
          { ...integration, connectedAccount: "example-bot" },
          {
            ...integration,
            id: "i2",
            name: "Routed",
            serviceHost: "fake.example.com",
            eventAgent: { id: "a1", name: "Lead", archived: false },
            grants: [],
          },
          {
            ...integration,
            id: "i3",
            name: "Personal",
            grants: [teamGrant, agentGrant],
          },
        ]}
        scopes={scopes}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />,
    );
    const table = within(screen.getByRole("table", { name: "Connections" }));
    const row = (name: RegExp) =>
      table.getByRole("link", { name }).closest("tr") as HTMLElement;
    expect(
      within(row(/Fake connection/)).getByTitle("example-bot"),
    ).toBeVisible();
    expect(within(row(/Routed/)).getByTitle("Unknown")).toBeVisible();
    expect(row(/Routed/)).toHaveTextContent("Fake, fake.example.com");
    expect(table.getByRole("columnheader", { name: "Access" })).toBeVisible();
    expect(
      table.queryByRole("columnheader", { name: "Event agent" }),
    ).toBeNull();
    expect(row(/Fake connection/)).toHaveTextContent("Team");
    expect(row(/Routed/)).toHaveTextContent("Nobody");
    const mixed = await within(row(/Personal/)).findByTitle(
      "Team, Ann @ General",
    );
    expect(mixed).toHaveTextContent("Team");
    expect(mixed).toHaveTextContent("1 agent");
  });
  it("filters by explicit agent grants, not event routing", () => {
    renderWithProviders(
      <IntegrationList
        integrations={[
          {
            ...integration,
            eventAgent: { id: "a2", name: "Ann", archived: false },
          },
          { ...integration, id: "i2", name: "Direct", grants: [agentGrant] },
        ]}
        agentIds={new Set(["a2"])}
        scopes={scopes}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: /Direct/ })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Fake connection/ })).toBeNull();
  });
  it("sorts problems first and leaves healthy connections without a state", () => {
    const needs = {
      ...integration,
      id: "1",
      name: "Mirror",
      signingSecretDescription: "Webhook signing secret",
      credential: null,
    };
    const ignored = {
      ...integration,
      id: "2",
      name: "Handbook",
      signingSecret: { valueSet: true, recorded: true },
      signingSecretDescription: "Webhook verification",
      signingSecretIgnoredAt: new Date(),
    };
    renderWithProviders(
      <IntegrationList
        integrations={[ignored, needs, integration]}
        scopes={scopes}
        sort={{ key: "problem", direction: "asc" }}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />,
    );
    const rows = within(
      screen.getByRole("table", { name: "Connections" }),
    ).getAllByRole("row");
    expect(
      rows
        .slice(1)
        .map((row) => within(row).getAllByRole("cell").at(-1)?.textContent),
    ).toEqual(["Needs credential+1", "New secret ignored", ""]);
    expect(
      screen.getByTitle("Needs credential, Missing signing secret"),
    ).toHaveTextContent("+1");
    for (const label of ["Needs credential", "New secret ignored"]) {
      const indicator = screen.getByText(label).closest(".text-attention");
      expect(indicator).toBeVisible();
      expect(indicator?.closest("td")?.className).not.toContain(":hidden");
    }
  });
  it("filters by service and by any problem of a connection", () => {
    const failing = {
      ...integration,
      id: "i2",
      name: "Failing",
      kind: "github",
      kindName: "GitHub",
      credential: null,
      handlers: integration.handlers.map((handler) => ({
        ...handler,
        paused: true,
        lastRunStatus: "failed" as const,
      })),
    };
    const list = (filter: {
      services?: string[];
      problems?: ConnectionAttention[];
    }) => (
      <IntegrationList
        integrations={[integration, failing]}
        {...filter}
        scopes={scopes}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />
    );
    const view = renderWithProviders(list({ problems: ["event-failed"] }));
    expect(screen.getByRole("link", { name: /Failing/ })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Fake connection/ })).toBeNull();
    expect(
      screen.getByTitle("Needs credential, Events paused, Last event failed"),
    ).toHaveTextContent("+2");
    view.rerenderNode(list({ services: ["fake"] }));
    expect(screen.getByRole("link", { name: /Fake connection/ })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Failing/ })).toBeNull();
    view.rerenderNode(list({ problems: ["reconnect"] }));
    expect(screen.queryByRole("table", { name: "Connections" })).toBeNull();
  });
  it("searches connections by service and pages names independently of details", () => {
    const items = Array.from({ length: 22 }, (_, i) => ({
      ...integration,
      id: `connection-${String(i)}`,
      name: `Connection ${String(i + 1).padStart(2, "0")}`,
      kind: i === 0 ? "notion" : "github",
      kindName: i === 0 ? "Notion" : "GitHub",
      authMode: "token" as const,
    }));
    const list = (query: string, page: number) => (
      <IntegrationList
        integrations={items}
        scopes={scopes}
        query={query}
        page={page}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />
    );
    const view = renderWithProviders(list("github", 2));
    const table = within(screen.getByRole("table", { name: "Connections" }));
    expect(table.getByRole("link", { name: /Connection 22/ })).toHaveAttribute(
      "href",
      "/settings/integrations/connection-21",
    );
    expect(table.queryByRole("link", { name: /Connection 01/ })).toBeNull();
    view.rerenderNode(list("notion", 1));
    expect(table.getByRole("link", { name: /Connection 01/ })).toBeVisible();
  });
  it("says when there are none", () => {
    renderWithProviders(
      <IntegrationList
        integrations={[]}
        scopes={scopes}
        onPage={vi.fn()}
        onSort={vi.fn()}
      />,
    );
    expect(screen.getByText(/No connections yet\./)).toBeInTheDocument();
  });

  it("manages people per kind", async () => {
    const user = userEvent.setup();
    const alex: ExternalIdentityDto = {
      kind: "fake",
      externalUserId: "u1",
      handle: "alex",
      source: "manual",
      email: null,
      user: { id: "user-1", name: "Ann", email: "ann@example.test" },
    };
    fake.client.integrations.removeIdentity.mockResolvedValue(undefined);
    fake.client.integrations.addIdentity
      .mockRejectedValueOnce(
        new ORPCError("IDENTITY_EXISTS", { defined: true, status: 409 }),
      )
      .mockResolvedValueOnce({ ...alex, externalUserId: "u2", handle: null });
    renderWithProviders(
      <>
        <section aria-label="People">
          <PeopleList integrations={[integration]} identities={[alex]} />
        </section>
      </>,
    );

    const people = screen.getByRole("region", { name: "People" });
    expect(people).toHaveTextContent("alex");
    expect(people).toHaveTextContent("Ann, linked by ID");
    await user.click(within(people).getByRole("button", { name: "Remove u1" }));
    expect(fake.client.integrations.removeIdentity).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Remove account" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(fake.client.integrations.removeIdentity.mock.calls[0]?.[0]).toEqual({
      kind: "fake",
      externalUserId: "u1",
    });

    await user.click(
      within(people).getByRole("button", { name: "Link by account ID" }),
    );
    await user.click(
      within(people).getByRole("button", { name: "Enter account ID" }),
    );
    await user.click(within(people).getByRole("button", { name: "Add as me" }));
    expect(
      await screen.findByText("Choose an account or enter its ID."),
    ).toBeVisible();
    await user.type(within(people).getByLabelText("Account ID"), " u2 ");
    await user.click(within(people).getByRole("button", { name: "Add as me" }));
    expect(
      await screen.findByText("This account is already listed."),
    ).toBeVisible();
    await user.click(within(people).getByRole("button", { name: "Add as me" }));
    await waitFor(() => {
      expect(fake.client.integrations.addIdentity).toHaveBeenCalledTimes(2);
    });
    expect(fake.client.integrations.addIdentity.mock.calls[1]?.[0]).toEqual({
      kind: "fake",
      externalUserId: "u2",
    });
  });
});
