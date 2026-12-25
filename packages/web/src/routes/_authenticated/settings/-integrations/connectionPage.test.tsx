import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  fireEvent,
  act,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentType, type ReactNode, useState } from "react";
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
import type {
  IntegrationEventDto,
  IntegrationEventsPage,
} from "@/definitions/integrationEvent.defn";
import type { OAuthAccountDto } from "@/definitions/oauth.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

const fake = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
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
      events: vi.fn(),
      latestEvent: vi.fn(),
      event: vi.fn(),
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
const { ConnectionOverview } = await import("./ConnectionOverview");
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
      lastEventRejected: false,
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

const delivered: IntegrationEventDto = {
  id: "event-1",
  receivedAt: new Date("2026-12-01T10:00:00Z"),
  sender: { id: "7", handle: "ann" },
  personEmail: "ann@example.test",
  objectRef: "acme/web#1",
  objectLabel: "Checkout redesign",
  ciCommit: null,
  outcome: "delivered",
  reason: null,
  lookup: null,
  error: null,
  agentIds: ["agent-1"],
  routedThrough: null,
};

function eventsPage(
  events: IntegrationEventDto[],
  changes: Partial<IntegrationEventsPage> = {},
): IntegrationEventsPage {
  return {
    events,
    total: events.length,
    lastRefusal: null,
    recordedSince: null,
    ...changes,
  };
}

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
  fake.client.integrations.events.mockResolvedValue(eventsPage([]));
  fake.client.integrations.latestEvent.mockResolvedValue(null);
});

async function showPage(changes: Partial<IntegrationDto> = {}, tab?: string) {
  fake.client.integrations.list.mockResolvedValue({
    integrations: [{ ...integration, ...changes }],
  });
  if (tab !== undefined) fake.search = { ...fake.search, tab };
  const Page = Route.options.component;
  if (Page === undefined) throw new Error("Missing route component");
  const view = renderWithProviders(<Page />);
  await screen.findByRole("tab", { name: /Overview/ });
  return view;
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
      "Events",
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
    expect(screen.queryByRole("tab", { name: "Events" })).toBeNull();
    expect(screen.queryByText("Latest event")).toBeNull();
    expect(fake.client.integrations.latestEvent).not.toHaveBeenCalled();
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

  it("links a rejected last event to Events", async () => {
    await showPage({
      handlers: integration.handlers.map((handler) => ({
        ...handler,
        lastRunAt: new Date(),
        lastRunStatus: "empty",
        lastEventRejected: true,
      })),
    });
    expect(screen.getByText("Last event rejected")).toBeVisible();
    expect(screen.getByRole("link", { name: "See events" })).toBeVisible();
  });

  it("says when no event arrived yet", async () => {
    await showPage();
    expect(await screen.findByText("None yet")).toBeVisible();
  });

  it("shows the latest event with a link to all events", async () => {
    fake.client.integrations.latestEvent.mockResolvedValue(delivered);
    await showPage();
    expect(
      await screen.findByRole("table", { name: "Events" }),
    ).toHaveTextContent("Checkout redesign");
    expect(screen.getByRole("link", { name: "All events" })).toBeVisible();
  });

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

  it("shows each event's captured reason and never invents one", async () => {
    const base = { ...delivered, personEmail: null, agentIds: [] };
    fake.client.integrations.events.mockResolvedValue(
      eventsPage([
        delivered,
        {
          ...base,
          id: "event-2",
          outcome: "skipped",
          reason: "unknown sender",
          lookup: "failed",
          error: "Service unavailable",
        },
        {
          ...base,
          id: "event-3",
          outcome: "skipped",
          reason: "unknown sender",
          lookup: "no email",
        },
        {
          ...base,
          id: "event-4",
          sender: null,
          objectRef: null,
          objectLabel: null,
          outcome: "not recorded",
        },
        { ...base, id: "event-5", outcome: "ignored", reason: "ci status" },
      ]),
    );
    await showPage({}, "events");
    const table = await screen.findByRole("table", { name: "Events" });
    const [, first, second, third, fourth, fifth] =
      within(table).getAllByRole("row");
    if (!first || !second || !third || !fourth || !fifth)
      throw new Error("Missing row");
    expect(
      within(first).getAllByRole("link", { name: /Manager/ })[0],
    ).toHaveAttribute("href", "/agents/agent-1");
    expect(first).toHaveTextContent("ann@example.test");
    expect(second).toHaveTextContent(
      "Unknown sender. The email lookup failed.",
    );
    expect(second).toHaveTextContent("Not linked");
    expect(third).toHaveTextContent("Unknown sender. Fake shows no email.");
    expect(fourth).toHaveTextContent("No reason recorded.");
    expect(fifth).toHaveTextContent("CI status update.");
    expect(fifth).not.toHaveTextContent("owner");
    expect(screen.getByText(/Ignored events are hidden/)).toBeVisible();
  });

  it("keeps the event search, filter and sort in the URL", async () => {
    fake.client.integrations.events.mockResolvedValue(eventsPage([delivered]));
    fake.search = { outcome: ["ignored"], q: "ann" };
    await showPage({}, "events");
    await screen.findByRole("table", { name: "Events" });
    expect(fake.client.integrations.events.mock.calls[0]?.[0]).toMatchObject({
      search: "ann",
      outcomes: ["ignored"],
      sort: "time",
      direction: "desc",
    });
    expect(screen.queryByText(/Ignored events are hidden/)).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Sender" }));
    expect(fake.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        search: expect.objectContaining({
          tab: "events",
          sort: "sender",
          dir: "asc",
          q: "ann",
        }) as unknown,
      }),
    );
  });

  it("returns to the last page when events disappear", async () => {
    fake.search = { page: 5 };
    fake.client.integrations.events.mockResolvedValue(
      eventsPage([], { total: 25 }),
    );
    await showPage({}, "events");
    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          search: expect.objectContaining({ page: 2 }) as unknown,
        }),
      );
    });
  });

  it("says when and why an event was refused", async () => {
    fake.client.integrations.events.mockResolvedValue(
      eventsPage([], {
        lastRefusal: { at: new Date(), reason: "rate limit" },
      }),
    );
    await showPage({}, "events");
    expect(await screen.findByText(/because of the rate limit/)).toBeVisible();
    expect(screen.getByText("No events.")).toBeVisible();
  });

  it("keeps the row order until the user re-sorts", async () => {
    const newer = {
      ...delivered,
      id: "event-2",
      sender: { id: "8", handle: "bob" },
      personEmail: null,
    };
    fake.client.integrations.events.mockResolvedValue(eventsPage([delivered]));
    const { queryClient } = await showPage({}, "events");
    const table = await screen.findByRole("table", { name: "Events" });
    fake.client.integrations.events.mockResolvedValue(
      eventsPage([newer, delivered]),
    );
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => {
      expect(within(table).getAllByRole("row")[2]).toHaveTextContent("bob");
    });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Re-sort" }));
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("bob");
    expect(table).toHaveFocus();
  });

  it.each<[string, Partial<IntegrationDto>, boolean]>([
    ["webhook", {}, true],
    [
      "Gmail",
      {
        kind: "oauth",
        handlers: [],
        account: {
          ...account,
          inbound: {
            enabledAt: new Date(0),
            watching: true,
            lastNotificationAt: null,
            stale: false,
            error: null,
            errorAt: null,
            gap: null,
          },
        },
      },
      false,
    ],
  ])("offers every sort of %s events", async (_name, changes, object) => {
    await showPage(changes, "events");
    await userEvent
      .setup()
      .click(await screen.findByRole("combobox", { name: /Sort by/ }));
    await screen.findByRole("option", { name: "Newest first" });
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([
      "Newest first",
      "Oldest first",
      "Sender, A to Z",
      "Sender, Z to A",
      ...(object ? ["Object, A to Z", "Object, Z to A"] : []),
      "Outcome, A to Z",
      "Outcome, Z to A",
    ]);
  });

  it("sorts from the control for narrow screens", async () => {
    fake.client.integrations.events.mockResolvedValue(eventsPage([delivered]));
    await showPage({}, "events");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("combobox", { name: /Sort by/ }));
    await user.click(
      await screen.findByRole("option", { name: "Oldest first" }),
    );
    expect(fake.navigate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        search: expect.objectContaining({
          sort: "time",
          dir: "asc",
        }) as unknown,
      }),
    );
  });

  it("keeps an open event and warns when it could not be refreshed", async () => {
    fake.client.integrations.events.mockResolvedValue(eventsPage([delivered]));
    fake.client.integrations.event.mockResolvedValue({
      ...delivered,
      response: null,
      log: [{ type: "console", text: "routed" }],
    });
    const { queryClient } = await showPage({}, "events");
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: /^Open event/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("routed");
    fake.client.integrations.event.mockRejectedValue(new Error("down"));
    await act(() => queryClient.invalidateQueries());
    expect(
      await within(dialog).findByText("The event could not be refreshed."),
    ).toBeVisible();
    expect(within(dialog).getByText("routed")).toBeVisible();
  });

  it("closes the open event when the connection changes", async () => {
    fake.client.integrations.latestEvent.mockResolvedValue(delivered);
    fake.client.integrations.event.mockResolvedValue({
      ...delivered,
      response: null,
      log: [],
    });
    function Overview() {
      const [id, setId] = useState("i1");
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setId("i2");
            }}
          >
            Switch
          </button>
          <ConnectionOverview
            integration={{ ...integration, id }}
            editable
            onAction={vi.fn()}
            onFocusLost={vi.fn()}
          />
        </>
      );
    }
    renderWithProviders(<Overview />);
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: /^Open event/ }));
    expect(await screen.findByRole("dialog")).toBeVisible();
    fireEvent.click(screen.getByText("Switch"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
  });

  it("warns when the latest event could not be refreshed", async () => {
    fake.client.integrations.latestEvent.mockResolvedValue(delivered);
    const { queryClient } = await showPage();
    await screen.findByRole("table", { name: "Events" });
    fake.client.integrations.latestEvent.mockRejectedValue(new Error("down"));
    await act(() => queryClient.invalidateQueries());
    expect(
      await screen.findByText("The latest event could not be refreshed."),
    ).toBeVisible();
    expect(screen.getByRole("table", { name: "Events" })).toBeVisible();
  });

  it("opens an event with its response and log", async () => {
    fake.client.integrations.events.mockResolvedValue(eventsPage([delivered]));
    fake.client.integrations.event.mockResolvedValue({
      ...delivered,
      response: { status: 200, headers: [], body: "ok" },
      log: [{ type: "console", text: "routed" }],
      ciSummary: null,
    });
    await showPage({}, "events");
    await userEvent.setup().click(
      await screen.findByRole("button", {
        name: "Open event from ann: Delivered",
      }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("routed")).toBeVisible();
    expect(within(dialog).getByText("200 ok")).toBeVisible();
    expect(fake.client.integrations.event.mock.calls[0]?.[0]).toEqual({
      integrationId: "i1",
      eventId: "event-1",
    });
  });

  it("shows a CI summary with its commit, agent and message", async () => {
    const summary: IntegrationEventDto = {
      ...delivered,
      id: "ci-1",
      sender: null,
      personEmail: null,
      objectLabel: null,
      ciCommit: "0123456789abcdef",
    };
    fake.client.integrations.events.mockResolvedValue(
      eventsPage([
        summary,
        {
          ...summary,
          id: "ci-2",
          outcome: "skipped",
          reason: "ci limit",
          agentIds: [],
        },
        {
          ...summary,
          id: "ci-3",
          outcome: "delivered",
          reason: "agent missing",
          agentIds: [],
        },
      ]),
    );
    fake.client.integrations.event.mockResolvedValue({
      ...summary,
      response: null,
      log: [],
      ciSummary: "CI passed for acme/web#1.",
    });
    await showPage({}, "events");
    expect((await screen.findAllByText("Commit 0123456"))[0]).toBeVisible();
    expect(
      screen.getAllByText(
        "The hourly limit of CI summaries for this commit was reached.",
      )[0],
    ).toBeInTheDocument();
    expect(
      screen.getAllByText("The agent no longer exists.")[0],
    ).toBeInTheDocument();
    const [open] = screen.getAllByRole("button", {
      name: "Open event from CI summary: Delivered",
    });
    if (open === undefined) throw new Error("Missing CI summary row");
    await userEvent.setup().click(open);
    const dialog = await screen.findByRole("dialog", { name: /^CI summary/ });
    expect(
      await within(dialog).findByText("CI passed for acme/web#1."),
    ).toBeVisible();
    expect(within(dialog).getByText("0123456789abcdef")).toBeVisible();
    expect(within(dialog).queryByText("Sender")).toBeNull();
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
