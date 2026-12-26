import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeContentsDto, ScopeDto } from "@/definitions/scope.defn";
import { TEST_POOLS, POOL_IDS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    scopes: {
      list: vi.fn(),
      contents: vi.fn(),
      ownedObjects: vi.fn(),
      history: vi.fn(),
      delete: vi.fn(),
      organization: vi.fn(),
      setInstructions: vi.fn(),
      setTrustPolicy: vi.fn(),
    },
    modelPools: { list: vi.fn() },
    agents: { list: vi.fn(), setManagesScope: vi.fn() },
    secrets: { list: vi.fn() },
    skills: { list: vi.fn() },
    triggers: { list: vi.fn() },
    integrations: { list: vi.fn() },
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
    search,
    to,
    hash,
    replace,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to?: string;
    params?: Record<string, string>;
    search?: unknown;
    hash?: string;
    replace?: boolean;
  }) => {
    void replace;
    const href = Object.entries(params ?? {}).reduce(
      (path, [key, value]) => path.replace(`$${key}`, value),
      to ?? "",
    );
    return (
      <a
        href={hash === undefined ? href : `${href}#${hash}`}
        data-search={JSON.stringify(search)}
        {...props}
      >
        {children}
      </a>
    );
  },
  useNavigate: () => vi.fn(),
}));

const { ScopesPage } = await import("./ScopesPage");

const scope = (n: number, name: string): ScopeDto => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
});

const agent = (
  n: number,
  name: string,
  scopeId: string,
  extra: Partial<AgentDto> = {},
): AgentDto => ({
  id: `6f9619ff-8b86-4011-b42d-00c04fc964f${String(n)}`,
  address: `6f9619f${String(n)}`,
  name,
  createdByAgentId: null,
  tags: [],
  role: "",
  kind: "general",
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
  ...extra,
});

const root = scope(1, "General");
const team = { ...scope(2, "Team"), trustPolicy: "Follow Ann." };
const lead = agent(1, "Lead", root.id, { managesScope: true });
const dev = agent(2, "Dev", team.id);
const old = agent(3, "Old", team.id, { archivedAt: new Date(0) });

const scopeGrant = (scopeId: string) => ({
  id: `grant-${scopeId}`,
  recipient: { kind: "scope" as const, id: scopeId, name: scopeId },
});

const counts = (scopeId: string): ScopeContentsDto => ({
  scopeId,
  agents: 0,
  secrets: 0,
  skills: 0,
  integrations: 0,
});

const notion: IntegrationDto = {
  id: "i1",
  kind: "notion",
  kindName: "Notion",
  name: "Handbook",
  authMode: "token",
  grants: [
    {
      ...scopeGrant(root.id),
      level: "native",
      agentCount: 1,
      grantedBy: null,
      grantedAt: new Date(0),
    },
  ],
  eventAgent: null,
  credential: { valueSet: true },
  credentialDescription: "Token",
  signingSecret: null,
  signingSecretDescription: null,
  signingSecretIgnoredAt: null,
  connectedAccount: null,
  serviceHost: null,
  allowUnknownSenders: false,
  configFields: [],
  configRevision: "",
  hasConfigChanges: false,
  handlers: [],
  tools: [],
  account: null,
  createdAt: new Date(0),
};

function renderPage(
  slug: string | undefined,
  archived?: boolean,
  historyPage?: number,
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ScopesPage slug={slug} search={{ archived, historyPage }} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fake.client.modelPools.list.mockResolvedValue({ pools: TEST_POOLS });
  fake.client.scopes.history.mockResolvedValue({ events: [], hasMore: false });
  fake.client.scopes.organization.mockResolvedValue({
    instructions: "Org rule.",
    updatedAt: new Date(0),
  });
  fake.client.scopes.list.mockResolvedValue({ scopes: [root, team] });
  fake.client.scopes.contents.mockResolvedValue({
    scopes: [counts(root.id), { ...counts(team.id), agents: 2 }],
  });
  fake.client.scopes.ownedObjects.mockResolvedValue({
    objects: [],
    totals: [],
  });
  fake.client.agents.list.mockResolvedValue({
    agents: [lead, dev, old],
    unread: [],
    machines: [],
    activity: [],
  });
  fake.client.secrets.list.mockResolvedValue({ secrets: [] });
  fake.client.skills.list.mockResolvedValue({ skills: [], unsaved: [] });
  fake.client.triggers.list.mockResolvedValue({ triggers: [] });
  fake.client.integrations.list.mockResolvedValue({
    integrations: [notion],
  });
});

describe("ScopesPage", () => {
  it("bounds long scope labels, reserves counts and reveals full names on focus", async () => {
    const longName =
      "Internationalization and Platform Infrastructure Coordination";
    const leaf = scope(4, longName);
    const managerName = "Coordinator for international platform infrastructure";
    fake.client.scopes.list.mockResolvedValue({ scopes: [root, team, leaf] });
    fake.client.agents.list.mockResolvedValue({
      agents: [
        agent(9, managerName, leaf.id, { managesScope: true }),
        ...Array.from({ length: 3 }, (_, i) =>
          agent(i + 4, `Member ${String(i)}`, leaf.id),
        ),
      ],
      machines: [],
      activity: [],
    });
    renderPage(leaf.slug);
    const list = await screen.findByRole("navigation", { name: "Scopes" });
    const link = await within(list).findByRole("link", {
      name: new RegExp(longName),
    });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link).toHaveClass("grid-cols-[minmax(0,1fr)_2rem]");
    expect(within(link).getByText(longName)).toHaveClass("line-clamp-2");
    expect(within(link).getByText(managerName)).toHaveClass("truncate");
    expect(within(link).getByText("4 agents")).toBeInTheDocument();
    const user = userEvent.setup();
    for (let i = 0; i < 10 && document.activeElement !== link; i++)
      await user.tab();
    expect(link).toHaveFocus();
    await vi.waitFor(() => {
      const hint = document.querySelector(
        "[data-slot=tooltip-content][data-open]",
      );
      expect(hint).toBeVisible();
      expect(hint).toHaveTextContent(longName);
      expect(hint).toHaveTextContent(managerName);
    });
  });

  it("lists the scopes flat by name with their managers", async () => {
    renderPage("team");
    expect(
      await screen.findByRole("heading", { name: "Team", level: 1 }),
    ).toBeVisible();
    const list = screen.getByRole("navigation", { name: "Scopes" });
    expect(
      within(list)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/scopes", "/scopes/general", "/scopes/team"]);
    expect(
      within(list).getByRole("link", { name: /General.*Lead/ }),
    ).toBeVisible();
    expect(within(list).getByRole("link", { name: /Team/ })).toHaveTextContent(
      "No manager",
    );
  });

  it("counts only the resources of the scope itself", async () => {
    fake.client.integrations.list.mockResolvedValue({
      integrations: [
        notion,
        {
          ...notion,
          id: "i2",
          grants: [scopeGrant(team.id)],
          kindName: "GitHub",
        },
      ],
    });
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        {
          id: "root-key",
          key: "release",
          grants: [scopeGrant(root.id)],
          valueSetAt: null,
        },
        {
          id: "team-key",
          key: "deploy",
          grants: [scopeGrant(team.id)],
          valueSetAt: new Date(0),
        },
      ],
    });
    renderPage("team");
    const resources = within(
      await screen.findByRole("region", { name: "Resources" }),
    );
    expect(
      await resources.findByRole("link", { name: /^Secrets/ }),
    ).toHaveTextContent("1 secret");
    expect(
      resources.getByRole("link", { name: /^Integrations/ }),
    ).toHaveTextContent("GitHub");
    expect(resources.queryByText(/Notion/)).not.toBeInTheDocument();
    expect(resources.queryByText(/missing value/)).not.toBeInTheDocument();
  });

  it("shows the instructions and trust policy of a scope", async () => {
    renderPage("team");
    const section = await screen.findByRole("region", {
      name: "Instructions",
    });
    expect(within(section).getByText("No instructions.")).toBeVisible();
    expect(
      within(section).getByRole("link", { name: "organization instructions" }),
    ).toHaveAttribute("href", "/scopes");
    expect(within(section).queryByText("Org rule.")).toBeNull();
    const trust = screen.getByRole("region", { name: "Trust policy" });
    expect(within(trust).getByText("Follow Ann.")).toBeVisible();

    const user = userEvent.setup();
    await user.click(
      within(section).getByRole("button", { name: "Edit instructions" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Instructions for Team",
    });
    expect(
      within(dialog).getByRole("textbox", { name: "Instructions" }),
    ).toHaveValue("");
    await user.keyboard("{Escape}");
    await user.click(
      within(trust).getByRole("button", { name: "Edit trust policy" }),
    );
    expect(
      within(
        await screen.findByRole("dialog", { name: "Trust policy for Team" }),
      ).getByRole("textbox", { name: "Trust policy" }),
    ).toHaveValue("Follow Ann.");
  });

  it("shows scope changes with actors, linked agents and exact timestamps", async () => {
    fake.client.scopes.history.mockResolvedValue({
      events: [
        {
          id: "event-1",
          actor: { kind: "person", id: "user-1", name: "Ann" },
          change: { kind: "created" },
          createdAt: new Date("2026-12-11T10:00:00Z"),
        },
        {
          id: "event-2",
          actor: {
            kind: "agent",
            id: lead.id,
            name: "Former lead",
            address: "abc123",
          },
          change: {
            kind: "manages",
            agent: { id: old.id, name: "Former name", address: "def456" },
            manages: true,
          },
          createdAt: new Date("2026-12-11T10:01:00Z"),
        },
      ],
      hasMore: true,
    });
    renderPage("team");
    const history = await screen.findByRole("region", { name: "History" });
    expect(
      await within(history).findByText("Created this scope."),
    ).toBeVisible();
    expect(within(history).getByText("By Ann")).toBeVisible();
    expect(
      within(history).getByTitle("Lead @ General").closest("a"),
    ).toHaveAttribute("href", `/agents/${lead.id}`);
    expect(
      within(history).getByTitle("Old @ Team").closest("a"),
    ).toHaveAttribute("href", `/agents/${old.id}`);
    expect(history.querySelector("time")).toHaveAttribute(
      "datetime",
      "2026-12-11T10:00:00.000Z",
    );
    expect(history.querySelector("time")?.closest("button")).toHaveAttribute(
      "aria-description",
    );
    expect(within(history).getByRole("link", { name: "Older" })).toBeVisible();
  });

  it("resets history paging when selecting another scope", async () => {
    renderPage("team", false, 3);
    const list = await screen.findByRole("navigation", { name: "Scopes" });
    const rootLink = within(list).getByRole("link", { name: /General/ });
    expect(rootLink).toHaveAttribute(
      "data-search",
      JSON.stringify({ archived: false }),
    );
    expect(await screen.findByRole("link", { name: "Newer" })).toHaveAttribute(
      "data-search",
      JSON.stringify({ archived: false, historyPage: 2 }),
    );
  });

  it("offers a retry beside history failures", async () => {
    fake.client.scopes.history.mockRejectedValue(new Error("Offline"));
    renderPage("team");
    const history = await screen.findByRole("region", { name: "History" });
    expect(
      await within(history).findByText(
        "Could not load history for this scope.",
      ),
    ).toBeVisible();
    fake.client.scopes.history.mockResolvedValue({
      events: [],
      hasMore: false,
    });
    await userEvent
      .setup()
      .click(within(history).getByRole("button", { name: "Retry" }));
    expect(
      await within(history).findByText(
        "Scope creation, manager changes and changes to the instructions and trust policy will appear here.",
      ),
    ).toBeVisible();
  });

  it("links every resource summary to the selected scope and keeps warnings visible", async () => {
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        {
          id: "secret",
          key: "api",
          grants: [scopeGrant(team.id)],
          valueSetAt: null,
        },
      ],
    });
    fake.client.integrations.list.mockResolvedValue({
      integrations: [
        { ...notion, grants: [scopeGrant(team.id)], credential: null },
      ],
    });
    renderPage("team");
    const resources = await screen.findByRole("region", { name: "Resources" });
    for (const name of ["Secrets", "Skills", "Integrations"]) {
      expect(
        await within(resources).findByRole("link", {
          name: new RegExp(`^${name}`),
        }),
      ).toHaveAttribute("data-search", JSON.stringify({ scope: "team" }));
    }
    expect(await within(resources).findByText("1 missing value")).toBeVisible();
    expect(within(resources).queryByText(/^Triggers/)).toBeNull();
    expect(within(resources).getByText("1 missing credential")).toBeVisible();
  });

  it("links the objects owned by agents of the scope", async () => {
    fake.client.scopes.ownedObjects.mockResolvedValue({
      objects: [
        {
          integrationId: notion.id,
          kind: "github",
          objectRef: "acme/widgets#42",
          agentId: dev.id,
          ownedAt: new Date(0),
        },
      ],
      totals: [{ integrationId: notion.id, total: 1 }],
    });
    renderPage("team");
    const objects = await screen.findByRole("region", {
      name: /Linked objects/,
    });
    expect(
      await within(objects).findByRole("link", {
        name: "acme/widgets#42",
      }),
    ).toHaveAttribute("href", "https://github.com/acme/widgets/issues/42");
    expect(
      within(objects).getByTitle("Dev @ Team").closest("a"),
    ).toHaveAttribute("href", `/agents/${dev.id}`);
  });

  it("links GitLab projects on the connection's own instance", async () => {
    const instance = {
      name: "instance",
      label: "Instance",
      description: "",
      columns: [],
      maxRows: 1,
    };
    const own = {
      ...notion,
      id: "00000000-0000-4000-8000-0000000000a1",
      kind: "gitlab",
      configFields: [
        {
          ...instance,
          rows: [
            {
              values: { url: "https://gitlab.example.com" },
              labels: { url: "https://gitlab.example.com" },
            },
          ],
          fixedUrl: { origin: "https://gitlab.example.com" },
        },
      ],
    };
    const hosted = {
      ...notion,
      id: "00000000-0000-4000-8000-0000000000a2",
      kind: "gitlab",
      configFields: [
        { ...instance, rows: [], fixedUrl: { origin: "https://gitlab.com" } },
      ],
    };
    const invalid = {
      ...notion,
      id: "00000000-0000-4000-8000-0000000000a3",
      kind: "gitlab",
      configFields: [{ ...instance, rows: [], fixedUrl: { origin: null } }],
    };
    fake.client.integrations.list.mockResolvedValue({
      integrations: [own, hosted, invalid],
    });
    fake.client.scopes.ownedObjects.mockResolvedValue({
      objects: [own, hosted, invalid].map((item, index) => ({
        integrationId: item.id,
        kind: "gitlab",
        objectRef: String(index + 7),
        agentId: dev.id,
        ownedAt: new Date(0),
      })),
      totals: [
        { integrationId: own.id, total: 1 },
        { integrationId: hosted.id, total: 1 },
        { integrationId: invalid.id, total: 1 },
      ],
    });
    renderPage("team");
    const objects = await screen.findByRole("region", {
      name: /Linked objects/,
    });
    expect(
      await within(objects).findByRole("link", { name: "7" }),
    ).toHaveAttribute("href", "https://gitlab.example.com/projects/7");
    expect(within(objects).getByRole("link", { name: "8" })).toHaveAttribute(
      "href",
      "https://gitlab.com/projects/8",
    );
    expect(within(objects).getByText("9")).toBeInTheDocument();
    expect(
      within(objects).queryByRole("link", { name: "9" }),
    ).not.toBeInTheDocument();
  });

  it("shows the first five agents and expands without losing their pools", async () => {
    const members = Array.from({ length: 7 }, (_, i) =>
      agent(i + 10, `Worker ${String(i)}`, team.id),
    );
    fake.client.agents.list.mockResolvedValue({
      agents: [lead, ...members],
      unread: [],
      machines: [],
      activity: [],
    });
    renderPage("team");
    const list = await screen.findByRole("list", { name: "Agents in Team" });
    await within(list).findByText("Worker 0");
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);
    expect(within(list).getAllByText(/Medium/).length).toBeGreaterThan(0);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(7);
  });

  it("previews five linked objects and expands the rest", async () => {
    fake.client.scopes.ownedObjects.mockResolvedValue({
      objects: Array.from({ length: 7 }, (_, i) => ({
        integrationId: notion.id,
        kind: "github",
        objectRef: `acme/widgets#${String(i + 101)}`,
        agentId: dev.id,
        ownedAt: new Date(i),
      })),
      totals: [{ integrationId: notion.id, total: 7 }],
    });
    renderPage("team");
    const objects = await screen.findByRole("region", {
      name: /Linked objects/,
    });
    await within(objects).findByRole("link", {
      name: "acme/widgets#107",
    });
    expect(within(objects).getAllByRole("listitem")).toHaveLength(5);
    await userEvent
      .setup()
      .click(
        within(objects).getByRole("button", { name: "Show 2 more objects" }),
      );
    expect(within(objects).getAllByRole("listitem")).toHaveLength(7);
  });

  it("keeps scope actions in one menu", async () => {
    renderPage("team");
    expect(await screen.findByRole("button", { name: "New" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete scope" })).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Rename or change color" }),
    ).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: "Delete scope" }),
    ).toBeVisible();
  });

  it("keeps the deletion blocker agent link anchored to the agents section", async () => {
    renderPage("team");
    const list = await screen.findByRole("list", { name: "Agents in Team" });
    expect(document.getElementById("scope-agents")).toContainElement(list);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "More actions" }));
    await userEvent
      .setup()
      .click(await screen.findByRole("menuitem", { name: "Delete scope" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      await within(dialog).findByRole("link", { name: "2" }),
    ).toHaveAttribute("href", "/scopes/team#scope-agents");
  });

  it("hides archived agents unless asked", async () => {
    renderPage("team");
    const members = await screen.findByRole("list", { name: "Agents in Team" });
    expect(within(members).getByText("Dev")).toBeVisible();
    expect(within(members).queryByText("Old")).toBeNull();
    expect(
      screen.getByRole("link", { name: "Show archived agents (1)" }),
    ).toBeVisible();
  });

  it("announces the scoped identity when an agent becomes a manager", async () => {
    const user = userEvent.setup();
    fake.client.agents.setManagesScope.mockResolvedValue({
      ...dev,
      managesScope: true,
    });
    renderPage("team");
    await user.click(
      await screen.findByRole("button", { name: "Actions for Dev @ Team" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Allow managing scope" }),
    );
    expect(
      await screen.findByText("Dev @ Team now manages its scope."),
    ).toBeInTheDocument();
    expect(fake.client.agents.setManagesScope).toHaveBeenCalledWith(
      { agentId: dev.id, managesScope: true },
      expect.anything(),
    );
  });

  it("shows archived agents on request", async () => {
    renderPage("team", true);
    const members = await screen.findByRole("list", { name: "Agents in Team" });
    expect(within(members).getByTitle("Old @ Team").closest("a")).toBeVisible();
  });

  it("says when no scope has the slug and links to the organization", async () => {
    renderPage("missing");
    expect(
      await screen.findByText("No scope has the slug missing."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open Organization" }),
    ).toHaveAttribute("href", "/scopes");
  });

  it("shows the organization instructions without a slug", async () => {
    renderPage(undefined);
    expect(
      await screen.findByRole("heading", { name: "Organization", level: 1 }),
    ).toBeVisible();
    expect(await screen.findByText("Org rule.")).toBeVisible();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Edit instructions" }));
    expect(
      within(
        await screen.findByRole("dialog", {
          name: "Organization instructions",
        }),
      ).getByRole("textbox", { name: "Instructions" }),
    ).toHaveValue("Org rule.");
  });

  it("omits Delete for the last scope", async () => {
    fake.client.scopes.list.mockResolvedValue({ scopes: [team] });
    renderPage("team");
    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Rename or change color" });
    expect(screen.queryByRole("menuitem", { name: "Delete scope" })).toBeNull();
  });
});
