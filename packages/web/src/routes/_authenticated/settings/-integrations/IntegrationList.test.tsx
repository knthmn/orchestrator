import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import { formatExactTime } from "@/components/ui/relative-time";
import type {
  ExternalIdentityDto,
  IntegrationConfigChangeDto,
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
      configHistory: vi.fn<
        (input: { integrationId: string; beforeId?: string }) => Promise<{
          changes: IntegrationConfigChangeDto[];
          nextBeforeId: string | null;
        }>
      >(),
      identities: vi.fn(),
      recentAccounts: vi.fn(),
      setAllowUnknownSenders: vi.fn(),
      addIdentity: vi.fn(),
      removeIdentity: vi.fn(),
      revealSigningSecret: vi.fn(),
      resetSigningSecret: vi.fn(),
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

const { IntegrationDetail } = await import("./IntegrationDetail");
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
    },
  ],
  tools: [{ name: "fake_post", description: "Post a comment." }],
  account: null,
  createdAt: new Date(),
};

const project = {
  values: { property: "property-1", database: "database-1" },
  labels: { property: "Projects", database: "Tasks" },
};
const area = {
  values: { property: "property-2", database: "database-2" },
  labels: { property: "Area", database: "Bugs" },
};
const settingsChange: IntegrationConfigChangeDto = {
  id: "change-1",
  changedAt: new Date("2026-11-07T10:00:00Z"),
  actor: { type: "person", id: "person-1", name: "Alex", linkable: false },
  field: "parentRelations",
  label: "Parent relations",
  columns: ["database", "property"],
  before: [],
  after: [project],
};

async function renderWithHistory() {
  const view = renderWithProviders(
    <IntegrationDetail
      integration={{ ...integration, hasConfigChanges: true }}
      onAction={vi.fn()}
    />,
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Settings changes" }));
  return view;
}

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
    expect(
      screen.queryByRole("button", { name: "Connection and routing" }),
    ).toBeNull();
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
    expect(
      screen.queryByRole("button", { name: "Technical details" }),
    ).toBeNull();
  });
  it("summarizes operations and discloses handler addresses and tools on request", async () => {
    renderWithProviders(
      <IntegrationDetail integration={integration} onAction={vi.fn()} />,
    );
    const team = screen.getByRole("region", { name: "Connection details" });
    expect(within(team).getByText("Credential")).toBeVisible();
    expect(within(team).getByText("Set")).toBeVisible();
    expect(team).toHaveTextContent("Last run Not run yet");
    expect(team).not.toHaveTextContent("https://app.test/api/webhooks/abc");
    expect(team).not.toHaveTextContent("Post a comment.");
    await userEvent
      .setup()
      .click(within(team).getByRole("button", { name: "Technical details" }));
    expect(team).toHaveTextContent("https://app.test/api/webhooks/abc");
    expect(team).toHaveTextContent("fake_post");
    expect(screen.queryByRole("region", { name: "General" })).toBeNull();
    expect(
      screen.queryByRole("table", { name: "Settings changes" }),
    ).toBeNull();
  });

  it("shows history newest first with labels and only links to available agents", async () => {
    const changedAt = new Date(Date.now() - 12 * 60_000);
    fake.client.integrations.configHistory.mockResolvedValue({
      nextBeforeId: null,
      changes: [
        {
          ...settingsChange,
          changedAt,
          actor: {
            type: "agent",
            id: "agent-1",
            name: "Manager",
            linkable: true,
          },
        },
        {
          ...settingsChange,
          id: "change-2",
          changedAt: new Date("2026-11-05T10:00:00Z"),
          before: [project],
          after: [area],
        },
        {
          ...settingsChange,
          id: "change-3",
          changedAt: new Date("2026-11-04T10:00:00Z"),
          actor: {
            type: "agent",
            id: "agent-2",
            name: "Former agent",
            linkable: false,
          },
          before: [area],
        },
      ],
    });
    await renderWithHistory();
    const history = within(
      await screen.findByRole("table", { name: "Settings changes" }),
    );
    const first = await history.findByRole("row", { name: /Manager/ });
    const second = history.getByRole("row", { name: /Alex/ });
    const third = history.getByRole("row", { name: /Agent unavailable/ });
    expect(history.getAllByRole("row").slice(1)).toEqual([
      first,
      second,
      third,
    ]);
    expect(first).toHaveTextContent("Parent relations");
    expect(first).toHaveTextContent("Added Tasks / Projects");
    expect(
      within(first).getByTitle("Manager @ Team").closest("a"),
    ).toHaveAttribute("href", "/agents/agent-1");
    expect(second).toHaveTextContent("Alex");
    expect(second).toHaveTextContent("Added Bugs / Area");
    expect(second).toHaveTextContent("Removed Tasks / Projects");
    expect(third).toHaveTextContent("Agent unavailable");
    expect(history.getAllByRole("link")).toHaveLength(1);
    expect(history.queryByText(/database-\d|property-\d/)).toBeNull();

    const time = history.getByText("12m ago").closest("time");
    expect(time).toHaveAttribute("datetime", changedAt.toISOString());
    expect(time?.parentElement).toHaveAttribute("aria-description");
    expect(history.getByText(formatExactTime("en", changedAt))).toHaveClass(
      "hidden",
      "pointer-coarse:block",
    );
  });

  it("distinguishes a reorder from a label change and preserves duplicate rows", async () => {
    fake.client.integrations.configHistory.mockResolvedValue({
      nextBeforeId: null,
      changes: [
        { ...settingsChange, before: [area, project], after: [project, area] },
        {
          ...settingsChange,
          id: "change-2",
          before: [project, project, project],
          after: [
            project,
            {
              ...project,
              labels: { ...project.labels, property: "Initiatives" },
            },
          ],
        },
      ],
    });
    await renderWithHistory();
    const history = within(
      await screen.findByRole("table", { name: "Settings changes" }),
    );
    expect(
      await history.findByText(
        "Reordered entries: Tasks / Projects and Bugs / Area",
      ),
    ).toBeVisible();
    expect(
      history.getByText("Renamed Tasks / Projects to Tasks / Initiatives"),
    ).toBeVisible();
    expect(history.getByText("Removed Tasks / Projects")).toBeVisible();
    expect(history.queryByText(/^Added/)).toBeNull();
  });

  it("requests history only for the visible integration and loads older results after a retry", async () => {
    const user = userEvent.setup();
    fake.client.integrations.configHistory
      .mockResolvedValueOnce({
        changes: [settingsChange],
        nextBeforeId: "change-1",
      })
      .mockRejectedValueOnce(new Error("request failed"))
      .mockResolvedValueOnce({
        changes: [
          {
            ...settingsChange,
            id: "change-2",
            actor: { ...settingsChange.actor, name: "Ann" },
          },
        ],
        nextBeforeId: null,
      });
    renderWithProviders(
      <IntegrationDetail
        integration={{ ...integration, hasConfigChanges: true }}
        onAction={vi.fn()}
      />,
    );
    expect(fake.client.integrations.configHistory).not.toHaveBeenCalled();
    const disclosure = screen.getByRole("button", { name: "Settings changes" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    await user.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(await screen.findByRole("row", { name: /Alex/ })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Older settings changes could not be loaded.",
    );
    expect(screen.getByRole("row", { name: /Alex/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    const older = await screen.findByRole("row", { name: /Ann/ });
    expect(screen.getAllByRole("row").at(-1)).toBe(older);
    expect(
      await screen.findByText(
        "1 more settings change loaded. 2 changes shown.",
      ),
    ).toHaveAttribute("role", "status");
    const end = screen.getByRole("button", { name: "No more changes" });
    expect(end).toHaveAttribute("aria-disabled", "true");
    expect(
      fake.client.integrations.configHistory.mock.calls.map(([input]) => input),
    ).toEqual([
      { integrationId: "i1" },
      { integrationId: "i1", beforeId: "change-1" },
      { integrationId: "i1", beforeId: "change-1" },
    ]);
  });

  it("keeps cached history rows and paging focus when a background refresh fails", async () => {
    fake.client.integrations.configHistory.mockResolvedValue({
      changes: [settingsChange],
      nextBeforeId: "change-1",
    });
    const view = await renderWithHistory();
    const cachedRow = await screen.findByRole("row", {
      name: new RegExp(settingsChange.actor.name),
    });
    const pager = await screen.findByRole("button", { name: "Load more" });
    pager.focus();
    fake.client.integrations.configHistory.mockRejectedValue(
      new Error("offline"),
    );
    await act(async () => {
      await view.queryClient.refetchQueries();
    });
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
    expect(cachedRow).toBeVisible();
    expect(pager).toHaveFocus();
    expect(pager).toHaveAttribute("aria-disabled", "true");
  });

  it("shows a retry when the first history page cannot be loaded", async () => {
    fake.client.integrations.configHistory
      .mockRejectedValueOnce(new Error("request failed"))
      .mockResolvedValueOnce({ changes: [settingsChange], nextBeforeId: null });
    await renderWithHistory();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Settings changes could not be loaded.",
    );
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("row", { name: /Alex/ })).toBeVisible();
  });

  it("offers deletion and shows the signing secret on request", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    fake.client.integrations.revealSigningSecret.mockResolvedValue({
      value: "secret_abc",
    });
    renderWithProviders(
      <IntegrationDetail
        integration={{
          ...integration,
          signingSecret: {
            valueSet: true,
            recorded: true,
          },
          signingSecretDescription: "Signing secret of the fake service",
        }}
        onAction={onAction}
      />,
    );
    const team = screen.getByRole("region", { name: "Connection details" });
    await user.click(
      within(team).getByRole("button", { name: "Connection and routing" }),
    );
    expect(within(team).getByText("Signing secret")).toBeVisible();
    expect(within(team).getAllByText("Set")).toHaveLength(2);
    expect(team).not.toHaveTextContent("secret_abc");
    await user.click(
      within(team).getByRole("button", {
        name: "Show the signing secret of Fake connection",
      }),
    );
    expect(await within(team).findByText("secret_abc")).toBeVisible();
    await user.click(
      within(team).getByRole("button", {
        name: "Hide the signing secret of Fake connection",
      }),
    );
    expect(team).not.toHaveTextContent("secret_abc");
    expect(
      fake.client.integrations.revealSigningSecret.mock.calls[0]?.[0],
    ).toEqual({ integrationId: "i1" });

    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: "Actions for the Fake connection integration",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(onAction.mock.calls.map(([action]) => action as string)).toEqual([
      "delete",
    ]);
  });

  it("says when a new signing secret was ignored, and resets it", async () => {
    const user = userEvent.setup();
    fake.client.integrations.resetSigningSecret
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(undefined);
    renderWithProviders(
      <IntegrationDetail
        integration={{
          ...integration,
          signingSecret: {
            valueSet: true,
            recorded: false,
          },
          signingSecretDescription: "Signing secret of the fake service",
          signingSecretIgnoredAt: new Date("2026-11-07T10:00:00Z"),
        }}
        onAction={vi.fn()}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Connection and routing" }),
    );
    expect(
      screen.getByText(/The service sent a new signing secret on/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
    await user.click(
      screen.getByRole("button", {
        name: "Reset signing secret of Fake connection",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(await screen.findByText(/It could not be reset/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(fake.client.integrations.resetSigningSecret).toHaveBeenCalledTimes(
        2,
      );
    });
    expect(
      fake.client.integrations.resetSigningSecret.mock.calls[1]?.[0],
    ).toEqual({ integrationId: "i1" });
  });

  it("returns reset focus to the actions menu after the secret value is removed", async () => {
    const user = userEvent.setup();
    let finishReset: (() => void) | undefined;
    fake.client.integrations.resetSigningSecret.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishReset = resolve;
        }),
    );
    const row = (valueSet: boolean) => (
      <IntegrationDetail
        integration={{
          ...integration,
          signingSecret: {
            valueSet,
            recorded: false,
          },
          signingSecretDescription: "Signing secret of the fake service",
        }}
        onAction={vi.fn()}
      />
    );
    const view = renderWithProviders(row(true));
    await user.click(
      screen.getByRole("button", { name: "Connection and routing" }),
    );
    await user.click(
      screen.getByRole("button", {
        name: "Reset signing secret of Fake connection",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Reset" }));
    view.rerenderNode(row(false));
    finishReset?.();
    await waitFor(() => {
      expect(
        screen.getByRole("button", {
          name: "Actions for the Fake connection integration",
        }),
      ).toHaveFocus();
    });
    expect(
      screen.queryByRole("button", {
        name: "Reset signing secret of Fake connection",
      }),
    ).toBeNull();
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

  it("toggles unknown senders and manages people per kind", async () => {
    const user = userEvent.setup();
    const alex: ExternalIdentityDto = {
      kind: "fake",
      externalUserId: "u1",
      handle: "alex",
      source: "manual",
      email: null,
      user: { id: "user-1", name: "Ann", email: "ann@example.test" },
    };
    fake.client.integrations.setAllowUnknownSenders.mockResolvedValue(
      undefined,
    );
    fake.client.integrations.removeIdentity.mockResolvedValue(undefined);
    fake.client.integrations.addIdentity
      .mockRejectedValueOnce(
        new ORPCError("IDENTITY_EXISTS", { defined: true, status: 409 }),
      )
      .mockResolvedValueOnce({ ...alex, externalUserId: "u2", handle: null });
    renderWithProviders(
      <>
        <IntegrationDetail integration={integration} onAction={vi.fn()} />
        <section aria-label="People">
          <PeopleList integrations={[integration]} identities={[alex]} />
        </section>
      </>,
    );

    await user.click(
      screen.getByRole("button", { name: "Connection and routing" }),
    );
    await user.click(
      screen.getByRole("checkbox", {
        name: "Wake the event agent for people not listed under People",
      }),
    );
    await waitFor(() => {
      expect(
        fake.client.integrations.setAllowUnknownSenders.mock.calls[0]?.[0],
      ).toEqual({ integrationId: "i1", allow: true });
    });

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
