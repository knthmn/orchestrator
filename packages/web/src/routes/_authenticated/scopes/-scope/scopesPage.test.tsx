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
import { POOL_IDS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    scopes: {
      list: vi.fn(),
      contents: vi.fn(),
      ownedObjects: vi.fn(),
      history: vi.fn(),
      setDefaultAgent: vi.fn(),
      setInstructions: vi.fn(),
    },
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
    void hash;
    void replace;
    const href = Object.entries(params ?? {}).reduce(
      (path, [key, value]) => path.replace(`$${key}`, value),
      to ?? "",
    );
    return (
      <a href={href} data-search={JSON.stringify(search)} {...props}>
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
  instructions: "",
  color: "gray",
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
  role: "",
  icon: "general",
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

const notion = {
  id: "i1",
  scopeId: root.id,
  kind: "notion",
  kindName: "Notion",
  agent: null,
  credential: { key: "notion", scopeId: root.id, valueSet: true },
} as IntegrationDto;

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
  it("shows where an inherited default agent, manager and integration come from", async () => {
    renderPage("team");

    expect(
      await screen.findByRole("heading", { name: "Team", level: 2 }),
    ).toBeVisible();
    const tree = screen.getByRole("navigation", { name: "Scope tree" });
    expect(
      within(tree).getByRole("link", { name: /Team.*Lead, inherited/ }),
    ).toHaveAttribute("aria-current", "page");

    const defaultCard = screen
      .getByRole("heading", { name: "Default agent" })
      .closest("div");
    expect(defaultCard).toHaveTextContent("Lead from Organization");
    const managers = screen
      .getByRole("heading", { name: "Managers" })
      .closest("div");
    expect(managers).toHaveTextContent("Lead from Organization");

    const integrations = screen.getByRole("region", { name: "Integrations" });
    expect(await within(integrations).findByText("Notion")).toBeVisible();
    expect(within(integrations).getByText("From Organization")).toBeVisible();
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
    expect(history.querySelector("time")?.title).not.toBe("");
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
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("No scope has the slug missing.");
    expect(
      within(alert).getByRole("link", { name: "Open the root scope" }),
    ).toHaveAttribute("href", "/scopes");
  });

  it("selects the root without a slug, without a Delete action", async () => {
    renderPage(undefined);
    expect(
      await screen.findByRole("heading", { name: "Organization", level: 2 }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Delete scope" })).toBeNull();
  });
});
