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
      setDefaultAgent: vi.fn(),
      setInstructions: vi.fn(),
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

const scope = (
  n: number,
  name: string,
  parentId: string | null,
  defaultAgentId: string | null = null,
): ScopeDto => ({
  id: `00000000-0000-4000-8000-00000000000${String(n)}`,
  parentId,
  slug: name.toLowerCase(),
  name,
  color: "gray",
  instructions: "",
  defaultAgentId,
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
  archivedAt: null,
  createdAt: new Date(0),
  ...extra,
});

const LEAD_ID = "6f9619ff-8b86-4011-b42d-00c04fc964f1";
const root = {
  ...scope(1, "Organization", null, LEAD_ID),
  instructions: "Root rule.",
};
const team = scope(2, "Team", root.id);
const lead = agent(1, "Lead", root.id, { managesScope: true });
const dev = agent(2, "Dev", team.id);
const old = agent(3, "Old", team.id, { archivedAt: new Date(0) });

const counts = (scopeId: string): ScopeContentsDto => ({
  scopeId,
  agents: 0,
  secrets: 0,
  skills: 0,
  triggers: 0,
  integrations: 0,
  memory: { preference: 0, convention: 0, lesson: 0, fact: 0 },
});

const notion: IntegrationDto = {
  id: "i1",
  scopeId: root.id,
  kind: "notion",
  kindName: "Notion",
  name: "Handbook",
  authMode: "token",
  includeDescendants: true,
  commandGrants: [],
  scopeObjects: [],
  agent: null,
  credential: { valueSet: true },
  credentialDescription: "Token",
  signingSecret: null,
  signingSecretDescription: null,
  signingSecretIgnoredAt: null,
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
  it("bounds deep tree labels, reserves counts and reveals full names on focus", async () => {
    const longName =
      "Internationalization and Platform Infrastructure Coordination";
    const child = scope(
      3,
      "Platform Infrastructure and Internationalization",
      team.id,
    );
    const leaf = scope(4, longName, child.id);
    const defaultName =
      "Default coordinator for international platform infrastructure";
    fake.client.scopes.list.mockResolvedValue({
      scopes: [root, team, child, leaf],
    });
    fake.client.agents.list.mockResolvedValue({
      agents: [
        { ...lead, name: defaultName },
        ...Array.from({ length: 4 }, (_, i) =>
          agent(i + 4, `Member ${i}`, leaf.id),
        ),
      ],
      machines: [],
      activity: [],
    });
    renderPage(leaf.slug);
    const tree = await screen.findByRole("navigation", { name: "Scope tree" });
    const link = await within(tree).findByRole("link", {
      name: new RegExp(longName),
    });
    expect(link).toHaveClass("grid-cols-[minmax(0,1fr)_2rem]");
    expect(link.style.paddingInlineStart).toBe("1.5rem");
    expect(within(link).getByText(longName)).toHaveClass("line-clamp-2");
    expect(within(link).getByText(`${defaultName}, inherited`)).toHaveClass(
      "truncate",
    );
    expect(within(link).getByText("4")).toBeVisible();
    const user = userEvent.setup();
    for (let i = 0; i < 5; i++) await user.tab();
    expect(link).toHaveFocus();
    await vi.waitFor(() => {
      const hint = document.querySelector(
        "[data-slot=tooltip-content][data-open]",
      );
      expect(hint).toBeVisible();
      expect(hint).toHaveTextContent(longName);
      expect(hint).toHaveTextContent(defaultName);
    });
  });

  it("shows where an inherited default agent, manager and integration come from", async () => {
    renderPage("team");

    expect(
      await screen.findByRole("heading", { name: "Team", level: 1 }),
    ).toBeVisible();
    const tree = screen.getByRole("navigation", { name: "Scope tree" });
    expect(
      within(tree).getByRole("link", { name: /Team.*Lead, inherited/ }),
    ).toHaveAttribute("aria-current", "page");

    expect(screen.getByText("Default agent").closest("div")).toHaveTextContent(
      "Leadinherited from Organization",
    );
    await userEvent.click(screen.getByRole("button", { name: "1 manager" }));
    const managerDialog = screen.getByRole("dialog");
    expect(
      within(managerDialog).getByRole("link", { name: "Lead" }),
    ).toBeVisible();
    expect(within(managerDialog).getByText(/from/)).toHaveTextContent(
      "from Organization",
    );
    await userEvent.keyboard("{Escape}");
    const resources = screen.getByRole("region", { name: "Resources" });
    expect(
      await within(resources).findByRole("link", { name: /^Integrations/ }),
    ).toHaveTextContent("Notion");
    expect(within(resources).getByText(/inherited from/)).toHaveTextContent(
      "Notion inherited from Organization",
    );
  });

  it("does not count an ancestor hidden by a nearer local-only resource", async () => {
    const leaf = scope(3, "Build", team.id);
    fake.client.scopes.list.mockResolvedValue({ scopes: [root, team, leaf] });
    fake.client.integrations.list.mockResolvedValue({
      integrations: [
        notion,
        {
          ...notion,
          id: "team-notion",
          scopeId: team.id,
          includeDescendants: false,
        },
      ],
    });
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        {
          id: "root-key",
          key: "release",
          scopeId: root.id,
          includeChildScopes: true,
          valueSetAt: null,
        },
        {
          id: "team-key",
          key: "release",
          scopeId: team.id,
          includeChildScopes: false,
          valueSetAt: null,
        },
      ],
    });
    renderPage("build");
    const resources = within(
      await screen.findByRole("region", { name: "Resources" }),
    );
    expect(
      await resources.findByRole("link", { name: /^Secrets/ }),
    ).toHaveTextContent("0 own, 0 inherited");
    expect(
      resources.getByRole("link", { name: /^Integrations/ }),
    ).toHaveTextContent("None");
    expect(resources.queryByText(/missing value/)).not.toBeInTheDocument();
  });

  it("shows the scope's instructions and those it inherits", async () => {
    renderPage("team");
    const section = await screen.findByRole("region", {
      name: "Instructions",
    });
    expect(within(section).getByText("No instructions.")).toBeVisible();
    expect(
      within(section).getByRole("link", { name: "Organization" }),
    ).toHaveAttribute("href", "/scopes/organization");
    expect(within(section).getByText("Root rule.")).toBeVisible();

    await userEvent
      .setup()
      .click(
        within(section).getByRole("button", { name: "Edit instructions" }),
      );
    const dialog = await screen.findByRole("dialog", {
      name: "Instructions for Team",
    });
    expect(
      within(dialog).getByRole("textbox", { name: "Instructions" }),
    ).toHaveValue("");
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
          actor: { kind: "agent", id: "lead", name: "Lead", address: "abc123" },
          change: {
            kind: "manages",
            agent: { id: "dev", name: "Dev", address: "def456" },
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
    expect(within(history).getByRole("link", { name: "Lead" })).toHaveAttribute(
      "href",
      "/agents/lead",
    );
    expect(within(history).getByRole("link", { name: "Dev" })).toHaveAttribute(
      "href",
      "/agents/dev",
    );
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
    const tree = await screen.findByRole("navigation", { name: "Scope tree" });
    const rootLink = within(tree).getByRole("link", { name: /Organization/ });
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
        "Scope creation, manager changes and default agent changes will appear here.",
      ),
    ).toBeVisible();
  });

  it("links every resource summary to the selected scope and keeps warnings visible", async () => {
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        { id: "secret", scopeId: team.id, key: "api", valueSetAt: null },
      ],
    });
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        { id: "trigger", scopeId: team.id, paused: true, failing: true },
      ],
    });
    fake.client.integrations.list.mockResolvedValue({
      integrations: [{ ...notion, credential: null }],
    });
    renderPage("team");
    const resources = await screen.findByRole("region", { name: "Resources" });
    for (const name of [
      "Secrets",
      "Skills",
      "Triggers",
      "Memory",
      "Integrations",
    ]) {
      expect(
        await within(resources).findByRole("link", {
          name: new RegExp(`^${name}`),
        }),
      ).toHaveAttribute("data-search", JSON.stringify({ scope: "team" }));
    }
    expect(await within(resources).findByText("1 missing value")).toBeVisible();
    expect(within(resources).getByText("1 failing")).toBeVisible();
    expect(within(resources).getByText("1 missing credential")).toBeVisible();
  });

  it("keeps scope and agent object ownership with external links", async () => {
    fake.client.integrations.list.mockResolvedValue({
      integrations: [
        {
          ...notion,
          kind: "github",
          scopeObjects: [
            {
              objectRef: "acme/widgets",
              ownedAt: new Date(0),
              scope: { id: team.id, name: team.name, slug: team.slug },
            },
          ],
        },
      ],
    });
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
        name: "acme/widgets",
      }),
    ).toHaveAttribute("href", "https://github.com/acme/widgets");
    expect(
      within(objects).getByRole("link", {
        name: "acme/widgets#42",
      }),
    ).toHaveAttribute("href", "https://github.com/acme/widgets/issues/42");
    expect(within(objects).getByRole("link", { name: "Team" })).toHaveAttribute(
      "href",
      "/scopes/team",
    );
    expect(within(objects).getByRole("link", { name: "Dev" })).toHaveAttribute(
      "href",
      `/agents/${dev.id}`,
    );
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

  it("keeps scope actions in one menu and omits root deletion", async () => {
    renderPage("team");
    expect(
      await screen.findByRole("button", { name: "Add scope" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete scope" })).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Rename or change color" }),
    ).toBeVisible();
    expect(
      screen.getByRole("menuitem", { name: "Set default agent" }),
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

  it("shows archived agents on request", async () => {
    renderPage("team", true);
    const members = await screen.findByRole("list", { name: "Agents in Team" });
    expect(within(members).getByText("Old")).toBeVisible();
  });

  it("says when no scope has the slug and links to the root", async () => {
    renderPage("missing");
    expect(
      await screen.findByText("No scope has the slug missing."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open the root scope" }),
    ).toHaveAttribute("href", "/scopes");
  });

  it("selects the root without a slug, without a Delete action", async () => {
    renderPage(undefined);
    expect(
      await screen.findByRole("heading", { name: "Organization", level: 1 }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete scope" })).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "More actions" }));
    await screen.findByRole("menuitem", { name: "Rename or change color" });
    expect(screen.queryByRole("menuitem", { name: "Delete scope" })).toBeNull();
  });
});
