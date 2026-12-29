import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto, AgentListDto } from "@/definitions/agent.defn";
import type { AttentionDto } from "@/definitions/attention.defn";
import type { ReminderListDto } from "@/definitions/reminder.defn";
import type {
  SubagentListDto,
  SubagentUsageDto,
} from "@/definitions/subagent.defn";
import type { TriggerListDto } from "@/definitions/trigger.defn";
import { POOL_IDS, TEST_POOLS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      list: vi.fn(() => Promise.resolve({ integrations: [] })),
    },
    modelPools: { list: vi.fn() },
    monitoring: { read: vi.fn(() => new Promise(() => {})) },
    agents: {
      create: vi.fn(),
      get: vi.fn(),
      listTags: vi.fn(() => Promise.resolve([])),
      update: vi.fn(),
      archive: vi.fn(),
      revive: vi.fn(),
      resetMachine: vi.fn(),
      list: vi.fn<() => Promise<AgentListDto>>(() =>
        Promise.resolve({ agents: [], machines: [], activity: [] }),
      ),
    },
    scopes: {
      list: vi.fn(() =>
        Promise.resolve({
          scopes: [
            {
              id: "00000000-0000-4000-8000-000000000001",
              slug: "general",
              name: "General",
              createdAt: new Date(0),
            },
            {
              id: "00000000-0000-4000-8000-000000000002",
              slug: "team-a",
              name: "Team A",
              createdAt: new Date(0),
            },
          ],
        }),
      ),
    },
    reminders: {
      list: vi.fn<() => Promise<ReminderListDto>>(() =>
        Promise.resolve({ reminders: [] }),
      ),
      cancel: vi.fn(),
    },
    triggers: {
      list: vi.fn<() => Promise<TriggerListDto>>(() =>
        Promise.resolve({ triggers: [] }),
      ),
    },
    desks: {
      agentAttention: vi.fn<() => Promise<AttentionDto | null>>(() =>
        Promise.resolve(null),
      ),
      updates: vi.fn(),
      history: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      subagents: vi.fn((): Promise<SubagentListDto> =>
        Promise.resolve({ subagents: [] }),
      ),
      subagentUsage: vi.fn<() => Promise<SubagentUsageDto>>(() =>
        Promise.resolve({ parentTotalTokens: 0, subagents: [] }),
      ),
      subagentUpdates: vi.fn(),
      subagentHistory: vi.fn(),
      stopSubagent: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    to: string;
    params?: { agentId?: string };
    search?: ((previous: object) => { subagent?: number }) | { range?: string };
    children: ReactNode;
  }) => {
    const subagent =
      typeof search === "function" ? search({}).subagent : undefined;
    return (
      <a
        href={
          subagent === undefined
            ? to.replace("$agentId", params?.agentId ?? "")
            : `?subagent=${String(subagent)}`
        }
        {...props}
      >
        {children}
      </a>
    );
  },
}));

mockElementSize();

const { AgentDialog } = await import("./AgentDialog");
const { orpc } = await import("@/lib/orpc");
const { AgentPage } = await import("./AgentPage");

const agent: AgentDto = {
  id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  address: "6f9619",
  name: "Web Dev",
  createdByAgentId: null,
  tags: [],
  role: "Builds the web app",
  kind: "general",
  instructions: "Run the tests.",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: "00000000-0000-4000-8000-000000000001",
  managesScope: false,
  administrator: false,
  administratorGrantedAt: null,
  administratorGrantedBy: null,
  archivedAt: null,
  createdAt: new Date(0),
};

function renderWithClient(children: ReactNode) {
  if (fake.client.modelPools.list.getMockImplementation() === undefined) {
    fake.client.modelPools.list.mockResolvedValue({ pools: TEST_POOLS });
  }
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryDefaults(orpc.modelPools.list.queryKey(), {
    staleTime: Infinity,
  });
  queryClient.setQueryData(orpc.modelPools.list.queryKey(), {
    pools: TEST_POOLS,
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <ComponentTestingProvider>{children}</ComponentTestingProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("AgentDialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("asks for a name before it creates an agent", async () => {
    const user = userEvent.setup();
    renderWithClient(<AgentDialog onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Create agent" }));

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("Enter a name for the agent.")).toBeVisible();
    expect(fake.client.agents.create).not.toHaveBeenCalled();
  });

  it("creates an agent", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    fake.client.agents.create.mockResolvedValue(agent);
    renderWithClient(<AgentDialog onClose={() => {}} onSaved={onSaved} />);

    await user.type(screen.getByLabelText("Name"), " Web Dev ");
    await user.type(screen.getByLabelText("Role"), "Builds the web app");
    await chooseOption(user, screen.getByLabelText("Model pool"), "Large");
    await chooseOption(user, screen.getByLabelText("Default view"), "People");
    await user.click(screen.getByLabelText("Kind"));
    const kindSearch = await screen.findByPlaceholderText("Search kinds");
    await user.type(kindSearch, "deploy");
    expect(
      (await screen.findAllByRole("option")).map((item) => item.textContent),
    ).toEqual([expect.stringMatching(/^Integrate/)]);
    await user.clear(kindSearch);
    await user.type(kindSearch, "build");
    await user.click(await screen.findByRole("option", { name: /^Build/ }));

    await vi.waitFor(() => {
      expect(screen.getByLabelText("Scope")).toBeEnabled();
    });
    await chooseOption(user, screen.getByLabelText("Scope"), "Team A");
    await user.type(screen.getByLabelText("Instructions"), "Run the tests.");
    await user.click(screen.getByRole("button", { name: "Create agent" }));

    expect(fake.client.agents.create).toHaveBeenCalledWith(
      {
        name: "Web Dev",
        role: "Builds the web app",
        kind: "build",
        tags: [],
        instructions: "Run the tests.",
        poolId: POOL_IDS.large,
        viewLevel: "people",
        scopeId: "00000000-0000-4000-8000-000000000002",
      },
      expect.anything(),
    );
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(agent);
    });
  });

  it("checks the role length and focuses the field", async () => {
    const user = userEvent.setup();
    renderWithClient(<AgentDialog onClose={() => {}} />);

    await user.type(screen.getByLabelText("Name"), "Web Dev");
    await user.click(screen.getByLabelText("Role"));
    await user.paste("x".repeat(101));
    await user.click(screen.getByRole("button", { name: "Create agent" }));

    expect(screen.getByLabelText("Role")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Role")).toHaveFocus();
    expect(
      screen.getByText("Shorten the role to 100 characters or fewer."),
    ).toBeVisible();
    expect(fake.client.agents.create).not.toHaveBeenCalled();
  });

  it("refreshes deleted pools and asks for another pool", async () => {
    const user = userEvent.setup();
    fake.client.agents.update.mockRejectedValueOnce(
      new ORPCError("POOL_NOT_FOUND", { defined: true }),
    );
    fake.client.modelPools.list.mockResolvedValue({
      pools: TEST_POOLS.filter((pool) => pool.id !== POOL_IDS.large),
    });
    renderWithClient(
      <AgentDialog
        agent={{ ...agent, poolId: POOL_IDS.large }}
        onClose={() => {}}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Save agent" }));

    expect(
      await screen.findByText(
        "This pool no longer exists. Choose another pool.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Model pool")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Model pool")).toHaveFocus();
    await vi.waitFor(() => {
      expect(fake.client.modelPools.list).toHaveBeenCalled();
    });
    await chooseOption(user, screen.getByLabelText("Model pool"), "Medium");
    expect(
      screen.queryByText("This pool no longer exists. Choose another pool."),
    ).not.toBeInTheDocument();
  });

  it("names the scope that already has the name next to the name field", async () => {
    const user = userEvent.setup();
    fake.client.agents.update.mockRejectedValue(
      new ORPCError("NAME_TAKEN", {
        defined: true,
        data: { scope: "general", name: "Web Dev" },
      }),
    );
    renderWithClient(<AgentDialog agent={agent} onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Save agent" }));

    expect(
      await screen.findByText("General already has an agent named Web Dev."),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });
});

describe("AgentPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.desks.updates.mockReturnValue(new Promise(() => {}));
  });

  it("previews long attention reasons and exposes the full content on demand", async () => {
    const user = userEvent.setup();
    const reason = "Confirm the release checks before proceeding. ".repeat(10);
    fake.client.desks.agentAttention.mockResolvedValue({
      agentId: agent.id,
      reason,
      since: new Date(),
      updatedAt: new Date(),
    });
    renderWithClient(<AgentPage agent={agent} />);
    const status = await screen.findByRole("status", {
      name: "Attention status",
    });
    const more = within(status).getByRole("button", {
      name: "Show full reason",
    });
    const body = document.getElementById(
      more.getAttribute("aria-controls") ?? "",
    );
    expect(status).toHaveTextContent(reason.trim());
    expect(body).toHaveClass("max-h-[2lh]", "overflow-hidden");
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    expect(more).toHaveAccessibleName("Collapse reason");
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(body).not.toHaveClass("max-h-[2lh]");
    await user.click(more);
    expect(more).toHaveAccessibleName("Show full reason");
    expect(body).toHaveClass("max-h-[2lh]", "overflow-hidden");
  });

  it("expands a reason when keyboard focus enters a preview link", async () => {
    const user = userEvent.setup();
    const reason =
      "Confirm the release checks before proceeding. ".repeat(8) +
      "[Checklist](https://example.com/checklist)";
    fake.client.desks.agentAttention.mockResolvedValue({
      agentId: agent.id,
      reason,
      since: new Date(),
      updatedAt: new Date(),
    });
    renderWithClient(<AgentPage agent={agent} />);
    const status = await screen.findByRole("status", {
      name: "Attention status",
    });
    const more = within(status).getByRole("button", {
      name: "Show full reason",
    });
    await user.click(more);
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.tab();
    expect(
      within(status).getByRole("link", { name: "Checklist" }),
    ).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "true");
  });

  it("retains an attention reason on refresh failure and offers compact retry", async () => {
    const user = userEvent.setup();
    const attention = {
      agentId: agent.id,
      reason: "Confirm the release checks.",
      since: new Date(),
      updatedAt: new Date(),
    };
    fake.client.desks.agentAttention.mockResolvedValue(attention);
    const view = renderWithClient(<AgentPage agent={agent} />);
    await screen.findByRole("status", { name: "Attention status" });
    fake.client.desks.agentAttention.mockRejectedValue(new Error("offline"));
    await act(async () => {
      await view.queryClient.invalidateQueries({
        queryKey: orpc.desks.agentAttention.queryKey({
          input: { agentId: agent.id },
        }),
      });
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "The attention status could not be loaded.",
    );
    expect(alert).not.toHaveClass("border-y");
    expect(
      screen.getByRole("status", { name: "Attention status" }),
    ).toHaveTextContent(attention.reason);
    fake.client.desks.agentAttention.mockResolvedValue(attention);
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("retains cached subagents on refresh failure and offers compact retry", async () => {
    const user = userEvent.setup();
    const subagents: SubagentListDto = {
      subagents: [
        {
          conversationId: 2,
          parentConversationId: 1,
          name: "reviewer",
          poolId: POOL_IDS.small,
          tools: [],
          task: "Review the change",
          status: "idle",
          spawnedAt: "2026-10-31T00:00:00.000Z",
        },
      ],
    };
    fake.client.desks.subagents.mockResolvedValue(subagents);
    const view = renderWithClient(<AgentPage agent={agent} />);
    const panel = await screen.findByRole("complementary", {
      name: "Agent details",
    });
    await user.click(within(panel).getByRole("tab", { name: /^Subagents/ }));
    await within(panel).findByRole("link", { name: /^reviewer/ });
    fake.client.desks.subagents.mockRejectedValue(new Error("offline"));
    await act(async () => {
      await view.queryClient.invalidateQueries({
        queryKey: orpc.desks.subagents.queryKey({
          input: { agentId: agent.id },
        }),
      });
    });
    const alert = await within(panel).findByRole("alert");
    expect(alert).not.toHaveClass("border-y");
    expect(
      within(panel).getByRole("link", { name: /^reviewer/ }),
    ).toBeVisible();
    fake.client.desks.subagents.mockResolvedValue(subagents);
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(within(panel).queryByRole("alert")).toBeNull();
    });
  });

  it("shows identity and status in the header, attention above the composer and the machine in Details", async () => {
    fake.client.agents.list.mockResolvedValue({
      agents: [agent],
      machines: [
        {
          agentId: agent.id,
          state: "on",
          cpuPercent: 12,
          memoryUsedBytes: 1024 ** 3,
          memoryTotalBytes: 4 * 1024 ** 3,
        },
      ],
      activity: [{ agentId: agent.id, working: true, failed: false }],
    });
    fake.client.desks.agentAttention.mockResolvedValue({
      agentId: agent.id,
      reason: "Enter the `openai` key.",
      since: new Date(),
      updatedAt: new Date(),
    });
    renderWithClient(<AgentPage agent={{ ...agent, managesScope: true }} />);
    const banner = await screen.findByRole("status", {
      name: "Attention status",
    });
    expect(within(banner).getByText("openai")).toBeVisible();
    expect(
      banner.compareDocumentPosition(screen.getByLabelText("Your message")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const header = screen.getByRole("region", { name: "Agent header" });
    expect(within(header).getByText("Manager")).toBeVisible();
    expect(within(header).getByText("General")).toBeVisible();
    expect(within(header).getByText("Working")).toHaveAttribute(
      "data-state",
      "working",
    );
    expect(within(header).queryByText(/Machine|GiB|Medium/)).toBeNull();
    const panel = screen.getByRole("complementary", {
      name: "Agent details",
    });
    expect(
      within(panel).getByRole("tab", { name: "Details", selected: true }),
    ).toBeVisible();
    expect(await within(panel).findByText("On")).toBeVisible();
    expect(within(panel).getByText("of 4.0 GiB")).toBeVisible();
    expect(within(panel).getByText("Medium")).toBeVisible();
    expect(
      within(panel).getByRole("link", { name: "Open in Monitoring" }),
    ).toBeVisible();
  });

  it("distinguishes a machine queue from a failed or idle desk", async () => {
    fake.client.agents.list.mockResolvedValue({
      agents: [agent],
      machines: [{ agentId: agent.id, state: "queued" }],
      activity: [{ agentId: agent.id, working: true, failed: false }],
    });
    renderWithClient(<AgentPage agent={agent} />);
    const panel = screen.getByRole("complementary", { name: "Agent details" });
    expect(await within(panel).findByText("Queued")).toBeVisible();
    expect(
      within(panel).getByText("Waiting for a machine slot."),
    ).toBeVisible();
    expect(screen.getByText("Working")).toBeVisible();
  });

  it("folds the last run into the idle or failed status", async () => {
    const ended = new Date(Date.now() - 2 * 3_600_000);
    fake.client.agents.list.mockResolvedValue({
      agents: [agent],
      machines: [],
      activity: [
        {
          agentId: agent.id,
          working: false,
          failed: false,
          lastRunEndedAt: ended,
        },
      ],
    });
    const view = renderWithClient(<AgentPage agent={agent} />);
    const header = screen.getByRole("region", { name: "Agent header" });
    await vi.waitFor(() => {
      expect(header.querySelector('[data-state="quiet"]')?.textContent).toBe(
        "Idle, last run 2h ago",
      );
    });
    fake.client.agents.list.mockResolvedValue({
      agents: [agent],
      machines: [],
      activity: [
        {
          agentId: agent.id,
          working: false,
          failed: true,
          lastRunEndedAt: ended,
        },
      ],
    });
    await act(async () => {
      await view.queryClient.invalidateQueries({
        queryKey: orpc.agents.list.queryKey(),
      });
    });
    expect(await within(header).findByText(/^Last turn failed/)).toBeVisible();
  });

  it("shows Working while only a subagent works", async () => {
    fake.client.agents.list.mockResolvedValue({
      agents: [agent],
      machines: [],
      activity: [{ agentId: agent.id, working: false, failed: false }],
    });
    fake.client.desks.subagents.mockResolvedValue({
      subagents: [
        {
          conversationId: 2,
          parentConversationId: 1,
          name: "reviewer",
          poolId: null,
          tools: [],
          task: "Review the change",
          status: "working",
          spawnedAt: "2026-10-31T00:00:00.000Z",
        },
      ],
    });
    renderWithClient(<AgentPage agent={agent} />);
    const header = screen.getByRole("region", { name: "Agent header" });
    expect(await within(header).findByText("Working")).toBeVisible();
  });

  it("shows the kind, tags and linked archived creator in the Details tab of the panel and the narrow sheet", async () => {
    const creator = {
      ...agent,
      id: "00000000-0000-4000-8000-000000000099",
      name: "Original lead",
      archivedAt: new Date(0),
    };
    fake.client.agents.list.mockResolvedValue({
      agents: [creator],
      machines: [],
      activity: [],
    });
    renderWithClient(
      <AgentPage
        agent={{
          ...agent,
          kind: "research",
          tags: ["docs", "review"],
          createdByAgentId: creator.id,
        }}
      />,
    );
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", {
      name: "Agent details",
    });
    const checkFacts = async (container: HTMLElement) => {
      expect(
        await within(container).findByRole("link", { name: creator.name }),
      ).toHaveAttribute("href", `/agents/${creator.id}`);
      expect(within(container).getByText("Research")).toBeVisible();
      expect(within(container).getByText("docs, review")).toBeVisible();
    };
    await checkFacts(panel);
    await user.click(screen.getByRole("button", { name: "Subagents: 0" }));
    const sheet = await screen.findByRole("dialog", {
      name: agent.name,
    });
    await checkFacts(sheet);
  });

  it("only polls lifetime usage while the desk or a helper works and refreshes after a completion between polls", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const usage = fake.client.desks.subagentUsage;
    const helper = {
      conversationId: 2,
      parentConversationId: 1,
      name: "reviewer",
      poolId: null,
      tools: [],
      task: "Review",
      status: "idle",
      spawnedAt: "2026-10-31T00:00:00.000Z",
    } as const;
    let deskWorks = false;
    let helperWorks = false;
    let endedAt = 100;
    const desk = () => ({
      agents: [agent],
      machines: [],
      activity: [
        {
          agentId: agent.id,
          working: deskWorks,
          failed: false,
          lastRunEndedAt: new Date(endedAt),
        },
      ],
    });
    const helpers = (): SubagentListDto => ({
      subagents: [
        { ...helper, tools: [], status: helperWorks ? "working" : "idle" },
      ],
    });
    fake.client.agents.list.mockImplementation(() => Promise.resolve(desk()));
    fake.client.desks.subagents.mockImplementation(() =>
      Promise.resolve(helpers()),
    );
    const view = renderWithClient(<AgentPage agent={agent} />);
    try {
      await screen.findByRole("complementary", {
        name: "Agent details",
      });
      await screen.findByText("0 tokens in total, 0 by subagents");
      const tick = async () => {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5000);
        });
      };
      const update = async () => {
        await act(async () => {
          view.queryClient.setQueryData(orpc.agents.list.queryKey(), desk());
          view.queryClient.setQueryData(
            orpc.desks.subagents.queryKey({ input: { agentId: agent.id } }),
            helpers(),
          );
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      };
      await tick();
      expect(usage).toHaveBeenCalledTimes(1);
      deskWorks = true;
      await update();
      await tick();
      expect(usage).toHaveBeenCalledTimes(2);
      deskWorks = false;
      helperWorks = true;
      await update();
      await tick();
      expect(usage).toHaveBeenCalledTimes(3);
      helperWorks = false;
      await update();
      expect(usage).toHaveBeenCalledTimes(4);
      await tick();
      expect(usage).toHaveBeenCalledTimes(4);
      endedAt = 200;
      await update();
      expect(usage).toHaveBeenCalledTimes(5);
      await tick();
      expect(usage).toHaveBeenCalledTimes(5);
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it("keeps usage on refresh failure and shares the same snapshot between the rail and sheet", async () => {
    const user = userEvent.setup();
    fake.client.desks.subagents.mockResolvedValue({
      subagents: [
        {
          conversationId: 2,
          parentConversationId: 1,
          name: "reviewer",
          poolId: null,
          tools: [],
          task: "Review the change",
          status: "idle",
          spawnedAt: "2026-10-31T00:00:00.000Z",
        },
      ],
    });
    const usage = {
      parentTotalTokens: 100,
      subagents: [
        { conversationId: 2, inputTokens: 15, outputTokens: 5, share: 0.2 },
      ],
    };
    fake.client.desks.subagentUsage.mockResolvedValue(usage);
    const view = renderWithClient(<AgentPage agent={agent} />);
    const panel = await screen.findByRole("complementary", {
      name: "Agent details",
    });
    const checkUsage = async (container: HTMLElement) => {
      expect(
        await within(container).findByText(
          "100 tokens in total, 20 by subagents",
        ),
      ).toBeVisible();
    };
    await checkUsage(panel);
    fake.client.desks.subagentUsage.mockRejectedValueOnce(new Error("offline"));
    await act(async () => {
      await view.queryClient.invalidateQueries({
        queryKey: orpc.desks.subagentUsage.queryKey({
          input: { agentId: agent.id },
        }),
      });
    });
    const alert = await within(panel).findByRole("alert");
    expect(alert).toHaveTextContent("Token usage could not be loaded.");
    await checkUsage(panel);
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(within(panel).queryByRole("alert")).toBeNull();
    });
    await user.click(screen.getByRole("button", { name: "Subagents: 1" }));
    await checkUsage(await screen.findByRole("dialog", { name: agent.name }));
  });

  it("archives an agent after confirmation", async () => {
    const user = userEvent.setup();
    fake.client.agents.archive.mockResolvedValue({
      ...agent,
      archivedAt: new Date(),
    });
    renderWithClient(<AgentPage agent={agent} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Archive agent" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive agent" }),
    );

    expect(fake.client.agents.archive).toHaveBeenCalledWith(
      { agentId: agent.id },
      expect.anything(),
    );
  });

  it("shows the agent's details in the header", async () => {
    renderWithClient(<AgentPage agent={agent} />);

    const header = screen.getByRole("region", { name: "Agent header" });
    expect(
      within(header).getByRole("heading", { name: "Web Dev" }),
    ).toBeVisible();
    expect(within(header).getByText("Builds the web app")).toBeVisible();
    expect(await within(header).findByText("General")).toBeVisible();
  });

  it("switches the transcript view and makes it the default from the actions menu", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    fake.client.agents.update.mockResolvedValue({
      ...agent,
      viewLevel: "people",
    });
    renderWithClient(<AgentPage agent={agent} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    const team = await screen.findByRole("menuitemradio", { name: /^Team/ });
    expect(team).toHaveAttribute("aria-checked", "true");
    expect(within(team).getByRole("img", { name: "Default" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: /the default$/ })).toBeNull();
    await user.click(screen.getByRole("menuitemradio", { name: "People" }));

    expect(
      await screen.findByRole("menuitemradio", { name: "People" }),
    ).toHaveAttribute("aria-checked", "true");
    await user.click(
      screen.getByRole("menuitem", { name: "Make People the default" }),
    );
    expect(fake.client.agents.update).toHaveBeenCalledWith(
      { agentId: agent.id, viewLevel: "people" },
      expect.anything(),
    );
  });

  it("opens the edit dialog from the agent actions", async () => {
    const user = userEvent.setup();
    renderWithClient(<AgentPage agent={agent} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit agent" }),
    );

    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Web Dev");
  });

  it("edits an archived agent without reviving it", async () => {
    const user = userEvent.setup();
    const archivedAt = new Date();
    fake.client.agents.update.mockResolvedValue({
      ...agent,
      name: "Renamed",
      archivedAt,
    });
    renderWithClient(<AgentPage agent={{ ...agent, archivedAt }} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await screen.findByRole("menuitem", { name: "Edit agent" });
    expect(
      screen.getAllByRole("menuitem").map((item) => item.textContent),
    ).toEqual(["Revive agent", "Edit agent", "Reset machine"]);
    await user.click(screen.getByRole("menuitemradio", { name: "All" }));
    expect(screen.getByRole("menuitemradio", { name: "All" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(screen.queryByRole("menuitem", { name: /the default$/ })).toBeNull();
    await user.click(screen.getByRole("menuitem", { name: "Edit agent" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "The agent stays archived. Changes apply when it is revived.",
    );
    const name = within(dialog).getByLabelText("Name");
    await user.clear(name);
    await user.type(name, "Renamed");
    await user.click(
      within(dialog).getByRole("button", { name: "Save agent" }),
    );

    expect(fake.client.agents.update).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: agent.id, name: "Renamed" }),
      expect.anything(),
    );
    expect(fake.client.agents.revive).not.toHaveBeenCalled();
  });

  it("shows an archived agent's chat without a composer and revives it", async () => {
    const user = userEvent.setup();
    fake.client.agents.revive.mockResolvedValue(agent);
    renderWithClient(
      <AgentPage agent={{ ...agent, archivedAt: new Date() }} />,
    );

    expect(screen.getByText("Archived")).toBeVisible();
    expect(
      screen.getByText(
        "This agent is archived. Revive it to send it messages.",
      ),
    ).toBeVisible();
    expect(screen.queryByLabelText("Your message")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Revive agent" }),
    );

    expect(fake.client.agents.revive).toHaveBeenCalledWith(
      { agentId: agent.id },
      expect.anything(),
    );
    await user.click(screen.getByRole("button", { name: "Revive agent" }));
    expect(fake.client.agents.revive).toHaveBeenCalledTimes(2);
  });

  it("lists the subagents and shows an open subagent's transcript instead of the chat", async () => {
    fake.client.desks.subagents.mockResolvedValue({
      subagents: [
        {
          conversationId: 2,
          parentConversationId: 1,
          name: "reviewer",
          poolId: POOL_IDS.small,
          tools: [],
          task: "Review the change",
          status: "working",
          spawnedAt: "2026-10-31T00:00:00.000Z",
        },
      ],
    });
    fake.client.desks.subagentUpdates.mockReturnValue(new Promise(() => {}));
    renderWithClient(<AgentPage agent={agent} subagent={2} />);

    expect(
      await screen.findByRole("heading", { name: "reviewer" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Subagents: 1, 1 working" }),
    ).toBeVisible();
    const panel = screen.getByRole("complementary", {
      name: "Agent details",
    });
    expect(
      within(panel).getByRole("link", { name: /^reviewer/ }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByLabelText("Your message").closest("[inert]"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Stop subagent" })).toBeVisible();
    const user = userEvent.setup();
    await user.click(within(panel).getByRole("tab", { name: "Details" }));
    expect(within(panel).getByText("Machine")).toBeVisible();
  });

  it("focuses the conversation when the transcript closes", async () => {
    fake.client.desks.subagents.mockResolvedValue({ subagents: [] });
    const view = renderWithClient(<AgentPage agent={agent} subagent={9} />);
    await screen.findByText("This subagent no longer exists.");

    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <ComponentTestingProvider>
          <AgentPage agent={agent} />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );

    const messages = screen.getByRole("region", { name: "Messages" });
    expect(messages).toHaveFocus();
    expect(messages.closest("[inert]")).toBeNull();
  });

  it("says when the subagents cannot be loaded and loads them again", async () => {
    const user = userEvent.setup();
    fake.client.desks.subagents.mockRejectedValueOnce(new Error("offline"));
    renderWithClient(<AgentPage agent={agent} />);

    const panel = await screen.findByRole("complementary", {
      name: "Agent details",
    });
    await user.click(within(panel).getByRole("tab", { name: /^Subagents/ }));
    expect(await within(panel).findByRole("alert")).toHaveTextContent(
      "The subagents could not be loaded.",
    );
    fake.client.desks.subagents.mockResolvedValue({ subagents: [] });
    await user.click(within(panel).getByRole("button", { name: "Retry" }));

    await vi.waitFor(() => {
      expect(
        screen.getByRole("complementary", { name: "Agent details" }),
      ).toHaveTextContent("No subagents yet");
    });
  });

  it("says when an opened subagent no longer exists", async () => {
    renderWithClient(<AgentPage agent={agent} subagent={9} />);

    expect(
      await screen.findByText("This subagent no longer exists."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Subagents: 0" })).toBeVisible();
    expect(
      screen.getByRole("complementary", { name: "Agent details" }),
    ).toHaveTextContent("No subagents yet");
  });

  it("resets the machine and keeps /work unless asked", async () => {
    const user = userEvent.setup();
    fake.client.agents.resetMachine.mockResolvedValue(agent);
    renderWithClient(<AgentPage agent={agent} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Reset machine" }),
    );
    const dialog = screen.getByRole("alertdialog");
    expect(
      within(dialog).getByRole("checkbox", { name: /Also delete \/work/ }),
    ).not.toBeChecked();
    await user.click(
      within(dialog).getByRole("button", { name: "Reset machine" }),
    );

    expect(fake.client.agents.resetMachine).toHaveBeenCalledWith(
      { agentId: agent.id, deleteWork: false },
      expect.anything(),
    );
  });

  it("opens the reset dialog unticked again after a reset with /work", async () => {
    const user = userEvent.setup();
    fake.client.agents.resetMachine.mockResolvedValue(agent);
    renderWithClient(<AgentPage agent={agent} />);
    const openDialog = async () => {
      await user.click(screen.getByRole("button", { name: "Agent actions" }));
      await user.click(
        await screen.findByRole("menuitem", { name: "Reset machine" }),
      );
      return screen.getByRole("alertdialog");
    };

    const first = await openDialog();
    await user.click(
      within(first).getByRole("checkbox", { name: /Also delete \/work/ }),
    );
    await user.click(
      within(first).getByRole("button", {
        name: "Reset machine and delete /work",
      }),
    );
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    const second = await openDialog();
    expect(
      within(second).getByRole("checkbox", { name: /Also delete \/work/ }),
    ).not.toBeChecked();
  });

  it("resets an archived agent's machine with /work and explains a refusal", async () => {
    const user = userEvent.setup();
    fake.client.agents.resetMachine.mockRejectedValueOnce(
      new ORPCError("AGENT_BUSY", { defined: true }),
    );
    renderWithClient(
      <AgentPage agent={{ ...agent, archivedAt: new Date() }} />,
    );

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Reset machine" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("checkbox", { name: /Also delete \/work/ }),
    );
    await user.click(
      within(dialog).getByRole("button", {
        name: "Reset machine and delete /work",
      }),
    );

    expect(fake.client.agents.resetMachine).toHaveBeenCalledWith(
      { agentId: agent.id, deleteWork: true },
      expect.anything(),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The agent or one of its subagents is working",
    );
  });
});
