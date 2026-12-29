import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AgentDto, AgentListDto } from "@/definitions/agent.defn";
import type { AttentionEntryDto } from "@/definitions/attention.defn";
import { POOL_IDS, TEST_POOLS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    desks: { attention: vi.fn() },
    scopes: { list: vi.fn() },
    modelPools: { list: vi.fn() },
    monitoring: { read: vi.fn() },
  },
  navigate: vi.fn(),
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
    to,
    search: _search,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    params?: { agentId?: string; scope?: string };
    to?: string;
    search?: unknown;
  }) => (
    <a href={`#${params?.agentId ?? params?.scope ?? to ?? ""}`} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => fake.navigate,
}));

const { AgentsPage } = await import("./AgentsPage");

const ROOT = "00000000-0000-4000-8000-000000000001";
const TEAM = "00000000-0000-4000-8000-000000000002";
const GIB = 1024 ** 3;
const NOW = new Date("2026-11-26T12:00:00Z").getTime();
const WAIT_MS = 10_000;

const agent = (
  n: number,
  name: string,
  extra: Partial<AgentDto> = {},
): AgentDto => ({
  id: `6f9619ff-8b86-4011-b42d-00c04fc964f${String(n)}`,
  address: name.toLowerCase().padEnd(6, "0"),
  name,
  createdByAgentId: null,
  tags: [],
  role: `${name} role`,
  kind: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: ROOT,
  managesScope: false,
  administrator: false,
  administratorGrantedAt: null,
  administratorGrantedBy: null,
  archivedAt: null,
  createdAt: new Date(n),
  ...extra,
});

const lead = agent(1, "Lead", { managesScope: true, poolId: POOL_IDS.large });
const web = agent(2, "Web", {
  scopeId: TEAM,
  poolId: POOL_IDS.small,
  createdByAgentId: lead.id,
  kind: "build",
  tags: ["project:atlas", "team:web"],
});
const notes = agent(3, "Notes", { scopeId: TEAM });
const old = agent(4, "Old", { archivedAt: new Date("2026-11-01T00:00:00Z") });

const attention = (agentId: string): AttentionEntryDto => ({
  agentId,
  agentName: "Notes",
  scopeId: TEAM,
  reason: "Enter the **openai** key.",
  since: new Date("2026-11-26T11:00:00Z"),
  updatedAt: new Date("2026-11-26T11:00:00Z"),
  lastMessage: null,
  lastReply: null,
});

const list: AgentListDto = {
  agents: [lead, web, notes, old],
  machines: [
    {
      agentId: lead.id,
      state: "on",
      memoryUsedBytes: 1.5 * GIB,
      memoryTotalBytes: 2 * GIB,
      cpuPercent: 40,
    },
    { agentId: web.id, state: "starting" },
    { agentId: notes.id, state: "off" },
    { agentId: old.id, state: "off" },
  ],
  activity: [
    {
      agentId: lead.id,
      working: true,
      failed: false,
      lastRunStartedAt: new Date(NOW - 120_000),
    },
    {
      agentId: web.id,
      working: false,
      failed: true,
      lastRunStartedAt: new Date(NOW - 3 * 3_600_000 - 60_000),
      lastRunEndedAt: new Date(NOW - 3 * 3_600_000),
    },
  ],
};

function sparks(metric: string, agentIds: string[]) {
  return {
    metric,
    system: false,
    overlapping: false,
    resolutionSeconds: 60,
    stepSeconds: 60,
    effectiveFrom: NOW - 3_600_000,
    effectiveTo: NOW,
    availableFrom: 0,
    truncated: false,
    series: agentIds.map((key) => ({
      key,
      name: "",
      kind: "agent",
      points: [0, 1].map((i) => ({
        at: NOW - (2 - i) * 60_000,
        end: NOW - (1 - i) * 60_000,
        elapsedSeconds: 60,
        partial: false,
        value: 0.3,
        amount: null,
        reportedCount: 1,
        missingCount: 0,
        unknownCoverageCount: 0,
      })),
    })),
    bands: [],
    peak: null,
    freshness: {
      pendingSources: 0,
      oldestPendingAt: null,
      provisional: false,
      droppedGaugeSamples: 0,
    },
  };
}

type Search = Parameters<typeof AgentsPage>[0]["search"];

function renderPage(search: Partial<Search> = {}) {
  const onSearch = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <TooltipProvider>
          <AgentsPage
            search={{
              query: "",
              scope: [],
              show: "active",
              sort: undefined,
              states: [],
              lastRun: null,
              page: 1,
              ...search,
            }}
            onSearch={onSearch}
            onCreate={() => {}}
          />
        </TooltipProvider>
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { onSearch, queryClient };
}

async function rows() {
  const table = await screen.findByRole(
    "table",
    { name: "Agents" },
    { timeout: WAIT_MS },
  );
  return within(table).getAllByRole<HTMLTableRowElement>("row").slice(1);
}

describe("AgentsPage", () => {
  it("shows waiting and saving machines without replacing desk status", async () => {
    fake.client.agents.list.mockResolvedValue({
      ...list,
      machines: [
        { agentId: lead.id, state: "queued" },
        { agentId: web.id, state: "saving" },
      ],
    });
    renderPage();
    const [first, second] = await rows();
    expect(first).toHaveTextContent("Queued");
    expect(first).toHaveTextContent("Working");
    expect(second).toHaveTextContent("Saving");
  });

  it("keeps cached rows, pagination and search focus after a refresh fails", async () => {
    const { queryClient } = renderPage();
    const table = await screen.findByRole(
      "table",
      { name: "Agents" },
      { timeout: WAIT_MS },
    );
    const search = screen.getByRole("searchbox");
    search.focus();
    fake.client.agents.list.mockRejectedValue(new Error("Unavailable"));
    await queryClient.invalidateQueries();
    expect(
      await screen.findByText("The agents could not be refreshed."),
    ).toBeVisible();
    expect(screen.getByRole("table", { name: "Agents" })).toBe(table);
    expect(search).toHaveFocus();
    expect(await rows()).toHaveLength(3);
    fake.client.agents.list.mockResolvedValue(list);
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => {
      expect(
        screen.queryByText("The agents could not be refreshed."),
      ).toBeNull();
    }, WAIT_MS);
  });

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    fake.client.agents.list.mockResolvedValue(list);
    fake.client.modelPools.list.mockResolvedValue({ pools: TEST_POOLS });
    fake.client.monitoring.read.mockImplementation(
      (input: { metric: string; agentIds: string[] }) =>
        Promise.resolve(sparks(input.metric, input.agentIds)),
    );
    fake.client.desks.attention.mockResolvedValue({
      entries: [attention(notes.id)],
    });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        {
          id: ROOT,
          slug: "general",
          name: "General",
          color: "gray",
          instructions: "",
          trustPolicy: "",
          createdAt: new Date(0),
        },
        {
          id: TEAM,
          slug: "team",
          name: "Team",
          color: "gray",
          instructions: "",
          trustPolicy: "",
          createdAt: new Date(0),
        },
      ],
    });
  });

  it("sorts by last run and shows scope, pool, state, attention and machine readings", async () => {
    renderPage();
    await vi.waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Lead");
    }, WAIT_MS);
    const [first, second, third] = await rows();
    expect(await rows()).toHaveLength(3);
    expect(first).toHaveTextContent("General· Lead role");
    expect(first).toHaveTextContent("Large");
    expect(
      within(first as HTMLElement).getByRole("link", {
        name: "Lead @ General",
      }),
    ).toHaveAttribute("href", `#${lead.id}`);
    expect(first).toHaveTextContent("Working");
    expect(first).toHaveTextContent("1.5 GiB");
    expect(first).toHaveTextContent("40%");
    await vi.waitFor(() => {
      expect(fake.client.monitoring.read).toHaveBeenCalledWith(
        expect.objectContaining({
          metric: "machine_cpu_percent",
          group: "agent",
          agentIds: [lead.id],
        }),
        expect.anything(),
      );
    }, WAIT_MS);
    expect(fake.client.monitoring.read).toHaveBeenCalledTimes(2);
    expect(second).toHaveTextContent("Web");
    expect(second).toHaveTextContent("Failed");
    expect(second).toHaveTextContent("Starting");
    expect(third).toHaveTextContent("Attention");
    expect(third).toHaveTextContent("Team·Enter the openai key.");
    expect(
      within(third as HTMLElement).getByRole("link", { name: "Notes @ Team" }),
    ).toHaveAccessibleDescription("Enter the openai key.");
    expect(
      within(first as HTMLElement).getByRole("link", {
        name: "Lead @ General",
      }),
    ).toHaveAccessibleDescription("Lead role");
    expect(third).toHaveTextContent("Off");
    expect(third).toHaveTextContent("Never");
    expect(
      screen.queryByRole("list", { name: "Summary" }),
    ).not.toBeInTheDocument();
  });

  it("filters by text", async () => {
    renderPage({ query: "WEB" });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(1);
    }, WAIT_MS);
    expect((await rows())[0]).toHaveTextContent("Web");
  });

  it("searches tag text and filters by current tag, kind and creator", async () => {
    renderPage({
      query: "ATLAS",
      tag: ["team:web"],
      kind: ["build"],
      createdBy: [lead.id],
    });
    const visible = await rows();
    expect(visible).toHaveLength(1);
    const row = within(visible[0] as HTMLElement);
    expect(row.getByRole("link", { name: "Web @ Team" })).toBeInTheDocument();
  });

  it("filters to the chosen scope only", async () => {
    renderPage({ scope: ["general"] });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(1);
    }, WAIT_MS);
    expect((await rows())[0]?.cells[0]?.textContent).toContain("Lead");
    cleanup();
    renderPage({ scope: ["team"] });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(2);
    }, WAIT_MS);
    expect((await rows()).map((row) => row.cells[0]?.textContent)).toEqual([
      expect.stringContaining("Web"),
      expect.stringContaining("Notes"),
    ]);
  });

  it("shows only archived agents when asked, and says when there are none", async () => {
    renderPage({ show: "archived" });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(1);
    }, WAIT_MS);
    expect((await rows())[0]).toHaveTextContent("Old");
    expect((await rows())[0]).toHaveTextContent("Archived");
  });

  it("says when no agent is archived", async () => {
    fake.client.agents.list.mockResolvedValue({
      ...list,
      agents: [lead, web, notes],
    });
    renderPage({ show: "archived" });
    await vi.waitFor(() => {
      expect(screen.getByText("No agents match these filters.")).toBeVisible();
    }, WAIT_MS);
  });

  it("shows archived agents in the same table when asked", async () => {
    renderPage({ show: "all" });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(4);
    }, WAIT_MS);
    const archived = (await rows()).find((row) =>
      row.textContent.includes("Old"),
    );
    expect(archived).toHaveTextContent("Archived");
  });

  it("sorts by a column and reports the order on the header", async () => {
    renderPage({ sort: { key: "pool", direction: "asc" } });
    await vi.waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Lead");
    }, WAIT_MS);
    expect((await rows()).map((row) => row.cells[0]?.textContent)).toEqual([
      expect.stringContaining("Lead"),
      expect.stringContaining("Notes"),
      expect.stringContaining("Web"),
    ]);
    expect(screen.getByRole("columnheader", { name: /Pool/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
  });

  it("cycles a column's sort on header clicks", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const { onSearch } = renderPage();
    await rows();

    await user.click(screen.getByRole("button", { name: "Memory" }));

    expect(onSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: { key: "memory", direction: "desc" } }),
    );
  });

  it("offers to clear filters that match nothing", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const { onSearch } = renderPage({ query: "nobody" });

    expect(
      await screen.findByText("No agents match these filters."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      scope: [],
      show: "active",
      sort: undefined,
      states: [],
      lastRun: null,
      page: 1,
    });
  });
  it("filters state and last run, including never ran", async () => {
    renderPage({
      states: ["attention"],
      lastRun: { kind: "preset", id: "never" },
    });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(1);
    }, WAIT_MS);
    expect((await rows())[0]).toHaveTextContent("Notes");
  });

  it("pages at 25 rows and keeps the current page on Re-sort", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    fake.client.agents.list.mockResolvedValue({
      ...list,
      agents: Array.from({ length: 60 }, (_, i) =>
        agent(i, `Agent ${String(i).padStart(2, "0")}`),
      ),
      machines: [],
      activity: [],
    });
    const { onSearch } = renderPage({
      page: 2,
      sort: { key: "agent", direction: "asc" },
    });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(25);
    }, WAIT_MS);
    expect((await rows())[0]).toHaveTextContent("Agent 25");
    expect(screen.getByText("26–50 of 60")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Page 3" }));
    expect(onSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 3 }),
    );
  });

  it("updates values in place, offers Re-sort and reacts to new attention", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    fake.client.desks.attention.mockResolvedValue({ entries: [] });
    const { queryClient } = renderPage();
    await vi.waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Lead");
    }, WAIT_MS);
    fake.client.agents.list.mockResolvedValue({
      ...list,
      activity: [
        ...list.activity.filter((activity) => activity.agentId !== web.id),
        {
          agentId: web.id,
          working: true,
          failed: false,
          lastRunStartedAt: new Date(),
        },
      ],
    });
    fake.client.desks.attention.mockResolvedValue({
      entries: [attention(notes.id)],
    });
    await queryClient.invalidateQueries();
    await vi.waitFor(async () => {
      expect((await rows())[1]).toHaveTextContent("Working");
    }, WAIT_MS);
    expect((await rows())[0]).toHaveTextContent("Lead");
    expect(
      await screen.findByRole("button", { name: "1 needs attention" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Re-sort" }));
    expect((await rows())[0]).toHaveTextContent("Web");
  });

  it("updates search while typing and resets paging", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const { onSearch } = renderPage({ page: 2 });
    await rows();
    await user.type(
      screen.getByRole("searchbox", { name: "Search agents" }),
      "x",
    );
    expect(onSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: "x", page: 1 }),
    );
  });
  it("keeps filtered membership until Re-sort", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const { queryClient } = renderPage({ states: ["attention"] });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(1);
    }, WAIT_MS);
    fake.client.desks.attention.mockResolvedValue({ entries: [] });
    await queryClient.invalidateQueries();
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0]).toHaveTextContent("Notes");
    await user.click(await screen.findByRole("button", { name: "Re-sort" }));
    expect(
      await screen.findByText("No agents match these filters."),
    ).toBeVisible();
  });

  it("actually re-sorts page 2 without returning to page 1", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    const agents = Array.from({ length: 60 }, (_, i) =>
      agent(i, `Agent ${String(i).padStart(2, "0")}`),
    );
    fake.client.agents.list.mockResolvedValue({
      ...list,
      agents,
      machines: [],
      activity: [],
    });
    const { queryClient, onSearch } = renderPage({
      page: 2,
      sort: { key: "agent", direction: "asc" },
    });
    await vi.waitFor(async () => {
      expect((await rows())[0]).toHaveTextContent("Agent 25");
    }, WAIT_MS);
    fake.client.agents.list.mockResolvedValue({
      ...list,
      agents: agents.map((agent, index) =>
        index === 59 ? { ...agent, name: "AAA" } : agent,
      ),
      machines: [],
      activity: [],
    });
    await queryClient.invalidateQueries();
    expect((await rows())[0]).toHaveTextContent("Agent 25");
    await user.click(await screen.findByRole("button", { name: "Re-sort" }));
    expect((await rows())[0]).toHaveTextContent("Agent 24");
    expect(screen.getByText("26–50 of 60")).toBeVisible();
    expect(screen.getByRole("table")).toHaveFocus();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("offers Retry for a failed list", async () => {
    vi.useRealTimers();
    const user = userEvent.setup();
    fake.client.agents.list.mockRejectedValue(new Error("offline"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The agents could not be loaded.",
    );
    fake.client.agents.list.mockResolvedValue(list);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(3);
    }, WAIT_MS);
  });
});
