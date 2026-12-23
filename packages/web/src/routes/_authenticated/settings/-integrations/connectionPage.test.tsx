import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import { formatExactTime } from "@/components/ui/relative-time";
import type {
  IntegrationConfigChangeDto,
  IntegrationDto,
} from "@/definitions/integration.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

const fake = vi.hoisted(() => ({
  search: {} as { tab?: string },
  navigate: vi.fn(),
  client: {
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: { resume: vi.fn() },
    integrations: {
      list: vi.fn(),
      delete: vi.fn(),
      removeObject: vi.fn(),
      setEventAgent: vi.fn(),
      kinds: vi.fn(),
      objects: vi.fn(),
      history: vi.fn(),
      configHistory: vi.fn<
        (input: { integrationId: string; beforeId?: string }) => Promise<{
          changes: IntegrationConfigChangeDto[];
          nextBeforeId: string | null;
        }>
      >(),
      setAllowUnknownSenders: vi.fn(),
      revealSigningSecret: vi.fn(),
      resetSigningSecret: vi.fn(),
    },
    oauth: { startLink: vi.fn(), setInbound: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@/lib/authClient", () => ({
  authClient: {
    useSession: () => ({ data: { user: { id: "user-1" } }, isPending: false }),
  },
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useParams: () => ({ integrationId: "i1" }),
    useSearch: () => fake.search,
    useNavigate: () => fake.navigate,
  }),
  Link: ({
    children,
    to,
    params,
    search,
  }: {
    children: ReactNode;
    to: string;
    params?: { agentId?: string; integrationId?: string };
    search?: Record<string, string>;
  }) => (
    <a
      href={`${to
        .replace("$integrationId", params?.integrationId ?? "")
        .replace("$agentId", params?.agentId ?? "")}${
        search === undefined ? "" : `?${new URLSearchParams(search).toString()}`
      }`}
    >
      {children}
    </a>
  ),
}));

mockElementSize();
const { ConnectionConfiguration } = await import("./ConnectionConfiguration");
const { Route } = await import("../integrations/$integrationId");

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

const account: OAuthAccountDto = {
  appId: "00000000-0000-4000-8000-000000000009",
  appName: "Company Google",
  provider: "google",
  requestedScopes: [],
  accountLabel: "support@example.test",
  verified: true,
  revokes: true,
  owner: { id: "user-1", name: "Ann" },
  grantedScopes: [],
  missingScopes: [],
  linkedAt: new Date(0),
  refreshedAt: null,
  reconnectRequiredAt: null,
  inbound: null,
  pushReady: false,
};

beforeEach(() => {
  fake.search = {};
  fake.navigate.mockReset();
  for (const group of Object.values(fake.client))
    for (const mock of Object.values(group)) mock.mockReset();
  fake.client.scopes.list.mockResolvedValue({ scopes });
  fake.client.agents.list.mockResolvedValue({
    agents: [{ id: "agent-1", name: "Manager", scopeId: TEAM_ID }],
  });
  fake.client.integrations.kinds.mockResolvedValue({ kinds: [] });
  fake.client.integrations.objects.mockResolvedValue({ objects: [], total: 0 });
});

async function showPage(changes: Partial<IntegrationDto> = {}, tab?: string) {
  fake.client.integrations.list.mockResolvedValue({
    integrations: [{ ...integration, ...changes }],
  });
  if (tab !== undefined) fake.search = { tab };
  const Page = Route.options.component;
  if (Page === undefined) throw new Error("Missing route component");
  renderWithProviders(<Page />);
  await screen.findByRole("tab", { name: /Overview/ });
}

async function renderWithHistory() {
  const view = renderWithProviders(
    <ConnectionConfiguration
      integration={{ ...integration, hasConfigChanges: true }}
      onAction={vi.fn()}
    />,
  );
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Settings changes" }));
  return view;
}

describe("connection page", () => {
  it("opens on Overview and puts each other tab in the URL", async () => {
    await showPage({ connectedAccount: "example-bot" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Overview",
      "Access",
      "Routing",
      "Configuration",
    ]);
    const overview = screen.getByRole("tabpanel", { name: "Overview" });
    expect(within(overview).getByText("example-bot")).toBeVisible();
    await userEvent.setup().click(screen.getByRole("tab", { name: "Access" }));
    expect(fake.navigate).toHaveBeenCalledWith({
      search: { tab: "access" },
      resetScroll: false,
    });
  });

  it("has no Routing for a custom OAuth account and falls back to Overview", async () => {
    await showPage(
      { kind: "oauth", account: { ...account, provider: "generic" } },
      "routing",
    );
    expect(screen.queryByRole("tab", { name: "Routing" })).toBeNull();
    expect(
      screen.getByRole("tab", { name: "Overview", selected: true }),
    ).toBeVisible();
    expect(screen.queryByText("Event agent")).toBeNull();
  });

  it("keeps Routing for a Gmail connection with inbound mail off", async () => {
    await showPage({ kind: "oauth", account }, "routing");
    expect(
      screen.getByRole("tab", { name: "Routing", selected: true }),
    ).toBeVisible();
  });

  it("does not let another person change an account's routing", async () => {
    await showPage(
      {
        kind: "oauth",
        account: { ...account, owner: { id: "user-2", name: "Sam" } },
      },
      "routing",
    );
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(
      screen.getByRole("checkbox", {
        name: "Wake the event agent for unknown senders",
      }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("lists each problem with its fix", async () => {
    fake.client.triggers.resume.mockResolvedValue({});
    await showPage({
      credential: null,
      signingSecretDescription: "Signing secret of the fake service",
      handlers: integration.handlers.map((handler) => ({
        ...handler,
        paused: true,
      })),
    });
    const overview = screen.getByRole("tabpanel", { name: /Overview/ });
    for (const name of ["Add credential", "Add signing secret"])
      expect(within(overview).getByRole("button", { name })).toBeVisible();
    await userEvent
      .setup()
      .click(within(overview).getByRole("button", { name: "Resume events" }));
    await waitFor(() => {
      expect(fake.client.triggers.resume).toHaveBeenCalledWith({
        triggerId: "t1",
      });
    });
  });

  it("returns focus to the tabs when resuming removes the problem", async () => {
    const [handler] = integration.handlers;
    if (handler === undefined) throw new Error("Missing handler");
    const paused = { ...handler, triggerId: "t1", paused: true };
    await showPage({ handlers: [paused] });
    fake.client.triggers.resume.mockResolvedValue({});
    fake.client.integrations.list.mockResolvedValue({
      integrations: [
        { ...integration, handlers: [{ ...paused, paused: false }] },
      ],
    });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Resume events" }));
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "Overview" })).toHaveFocus();
    });
    expect(screen.queryByRole("button", { name: "Resume events" })).toBeNull();
  });

  it.each([
    [null, "None yet"],
    [new Date(Date.now() - 2 * 3_600_000), "ago"],
  ] as const)(
    "shows the last Gmail event at %s",
    async (lastNotificationAt, text) => {
      await showPage({
        kind: "oauth",
        handlers: [],
        account: {
          ...account,
          inbound: {
            enabledAt: new Date(0),
            watching: true,
            lastNotificationAt,
            stale: false,
            error: null,
            errorAt: null,
            gap: null,
          },
        },
      });
      const label = screen.getByText("Last event");
      expect(label.parentElement).toHaveTextContent(text);
    },
  );

  it("says why stopped inbound mail could not be retried", async () => {
    fake.client.oauth.setInbound.mockRejectedValue(
      new ORPCError("INBOUND_UNAVAILABLE", {
        defined: true,
        data: { message: "Set up Gmail push on Company Google first." },
      }),
    );
    await showPage({
      kind: "oauth",
      account: {
        ...account,
        inbound: {
          enabledAt: new Date(0),
          watching: false,
          lastNotificationAt: null,
          stale: false,
          error: "Gmail cannot publish to the topic.",
          errorAt: new Date(0),
          gap: null,
        },
      },
    });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Set up Gmail push on Company Google first.",
    );
  });

  it("resets an ignored signing secret from Overview and returns focus to the tabs", async () => {
    const user = userEvent.setup();
    fake.client.integrations.resetSigningSecret
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(undefined);
    await showPage({
      signingSecret: { valueSet: true, recorded: true },
      signingSecretDescription: "Signing secret of the fake service",
      signingSecretIgnoredAt: new Date(),
    });
    await user.click(
      screen.getByRole("button", { name: "Reset signing secret" }),
    );
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(await screen.findByText(/It could not be reset/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(
      fake.client.integrations.resetSigningSecret.mock.calls[1]?.[0],
    ).toEqual({ integrationId: "i1" });
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: /Overview/ })).toHaveFocus();
    });
  });

  it("changes whether unknown senders wake the event agent", async () => {
    fake.client.integrations.setAllowUnknownSenders.mockResolvedValue(
      undefined,
    );
    await showPage({}, "routing");
    await userEvent.setup().click(
      screen.getByRole("checkbox", {
        name: "Wake the event agent for unknown senders",
      }),
    );
    await waitFor(() => {
      expect(
        fake.client.integrations.setAllowUnknownSenders.mock.calls[0]?.[0],
      ).toEqual({ integrationId: "i1", allow: true });
    });
    expect(screen.getByRole("link", { name: "People" })).toHaveAttribute(
      "href",
      "/settings/people",
    );
  });

  it("offers deletion in the header menu", async () => {
    const user = userEvent.setup();
    await showPage();
    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "Delete the Fake connection integration?",
    );
  });
});

describe("connection configuration", () => {
  it("shows the webhook address, tools and connection ID", () => {
    renderWithProviders(
      <ConnectionConfiguration
        integration={{
          ...integration,
          tools: Array.from({ length: 7 }, (_, index) => ({
            name: `fake_tool_${String(index)}`,
            description: "Does something.",
          })),
        }}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText("https://app.test/api/webhooks/abc")).toBeVisible();
    expect(screen.getByText("i1")).toBeVisible();
    expect(screen.getAllByText(/^fake_tool_/)).toHaveLength(5);
  });

  it("shows the signing secret only on request", async () => {
    const user = userEvent.setup();
    fake.client.integrations.revealSigningSecret.mockResolvedValue({
      value: "secret_abc",
    });
    renderWithProviders(
      <ConnectionConfiguration
        integration={{
          ...integration,
          signingSecret: { valueSet: true, recorded: true },
          signingSecretDescription: "Signing secret of the fake service",
        }}
        onAction={vi.fn()}
      />,
    );
    expect(screen.queryByText("secret_abc")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Show signing secret" }),
    );
    expect(await screen.findByText("secret_abc")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Hide signing secret" }),
    );
    expect(screen.queryByText("secret_abc")).toBeNull();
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
      <ConnectionConfiguration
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
});
