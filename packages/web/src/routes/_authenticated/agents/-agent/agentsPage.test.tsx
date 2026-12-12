import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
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
    modelPools: { list: vi.fn() },
    agents: { list: vi.fn() },
    desks: { attention: vi.fn() },
    scopes: { list: vi.fn() },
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
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    params: { agentId: string };
  }) => (
    <a href={`#${params.agentId}`} {...props}>
      {children}
    </a>
  ),
  useNavigate: () => fake.navigate,
}));

const { orpc } = await import("@/lib/orpc");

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
  role: `${name} role`,
  icon: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: ROOT,
  managesScope: false,
  archivedAt: null,
  createdAt: new Date(n),
  ...extra,
});

const lead = agent(1, "Lead", { managesScope: true, poolId: POOL_IDS.large });
const web = agent(2, "Web", { scopeId: TEAM, poolId: POOL_IDS.small });
const notes = agent(3, "Notes", { scopeId: TEAM });
const old = agent(4, "Old", { archivedAt: new Date("2026-11-01T00:00:00Z") });

const attention = (agentId: string): AttentionEntryDto => ({
  agentId,
  agentName: "Notes",
  scopeId: TEAM,
  reason: "Enter the **openai** key.",
  since: new Date("2026-11-26T11:00:00Z"),
  updatedAt: new Date("2026-11-26T11:00:00Z"),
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

type Search = Parameters<typeof AgentsPage>[0]["search"];

function renderPage(search: Partial<Search> = {}) {
  const onSearch = vi.fn();
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryDefaults(orpc.modelPools.list.queryKey(), {
    staleTime: Infinity,
  });
  queryClient.setQueryData(orpc.modelPools.list.queryKey(), {
    pools: TEST_POOLS,
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <TooltipProvider>
          <AgentsPage
            search={{
              query: "",
              scope: undefined,
              show: "active",
              sort: undefined,
              ...search,
            }}
            onSearch={onSearch}
            onCreate={() => {}}
          />
        </TooltipProvider>
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { onSearch };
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
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    fake.client.agents.list.mockResolvedValue(list);
    fake.client.desks.attention.mockResolvedValue({
      entries: [attention(notes.id)],
    });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        {
          id: ROOT,
          parentId: null,
          slug: "organization",
          name: "Organization",
          instructions: "",
          defaultAgentId: null,
          createdAt: new Date(0),
        },
        {
          id: TEAM,
          parentId: ROOT,
          slug: "team",
          name: "Team",
          instructions: "",
          defaultAgentId: null,
          createdAt: new Date(0),
        },
      ],
    });
  });

  it("shows each active agent's scope, pool, state, last run and machine use, agents that need attention first", async () => {
    renderPage();

    await vi.waitFor(async () => {
      expect(within((await rows())[0] as HTMLElement).getByText("Notes"));
    }, WAIT_MS);
    const [first, second, third] = await rows();
    expect(await rows()).toHaveLength(3);
    expect(first).toHaveTextContent("Needs attention");
    expect(first).toHaveTextContent("Enter the openai key.");
    expect(first).toHaveTextContent("Machine off");
    expect(first).toHaveTextContent("Never");
    expect(second).toHaveTextContent("Lead");
    expect(second).not.toHaveTextContent("Needs attention");
    expect(second).toHaveTextContent("Organization(manager)");
    expect(second).toHaveTextContent("Large");
    expect(second).toHaveTextContent("Working");
    expect(second).toHaveTextContent("Machine on");
    expect(second).toHaveTextContent("Now");
    expect(second).toHaveTextContent("1.5 / 2.0 GiB");
    expect(second).toHaveTextContent("40%");
    expect(third).toHaveTextContent("Web");
    expect(third).toHaveTextContent("Last turn failed");
    expect(third).toHaveTextContent("Machine starting");
    expect(third).toHaveTextContent("3 hours ago");
    expect(third).toHaveTextContent("No reading");
    expect(
      within(screen.getByRole("list", { name: "Summary" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["3 agents", "1 machine running", "1.5 of 2 GiB", "1 working"]);
  });

  it("filters by text", async () => {
    renderPage({ query: "WEB" });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(1);
    }, WAIT_MS);
    expect((await rows())[0]).toHaveTextContent("Web");
  });

  it("filters to a scope and the scopes below it", async () => {
    renderPage({ scope: "team" });
    await vi.waitFor(async () => {
      expect(await rows()).toHaveLength(2);
    }, WAIT_MS);
    expect((await rows()).map((row) => row.cells[0]?.textContent)).toEqual([
      expect.stringContaining("Notes"),
      expect.stringContaining("Web"),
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
      expect(screen.getByText("No agent is archived.")).toBeVisible();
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
      await screen.findByText("No agent matches these filters."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear the filters" }));

    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      scope: undefined,
      show: "active",
      sort: undefined,
    });
  });
});
