import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { DeskEvent } from "@/definitions/desk.defn";
import type { SubagentDto } from "@/definitions/subagent.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: {
      subagents: vi.fn(),
      subagentEvents: vi.fn(),
      stopSubagent: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", async () => {
  const { createTanstackQueryUtils } = await import("@orpc/tanstack-query");
  return {
    client: fake.client,
    orpc: createTanstackQueryUtils(fake.client as never),
  };
});

const { SubagentsPanel } = await import("./SubagentsPanel");

const AGENT_ID = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

const subagent = (overrides: Partial<SubagentDto>): SubagentDto => ({
  conversationId: 2,
  parentConversationId: 1,
  name: "reviewer",
  tier: "small",
  tools: ["read"],
  task: "Review the change",
  status: "working",
  spawnedAt: "2026-10-31T00:00:00.000Z",
  ...overrides,
});

async function* transcript(): AsyncGenerator<DeskEvent[]> {
  yield [
    {
      type: "snapshot",
      entries: [
        {
          id: 3,
          conversationId: 2,
          kind: "pi.user",
          model: [{ role: "user", content: "Review the change", timestamp: 0 }],
        },
      ],
      tools: [],
      nestedTools: [],
      compactions: [],
      inbox: [],
      agent: {},
      usage: { models: {}, tools: {} },
    } as unknown as DeskEvent,
  ];
  await new Promise(() => {});
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <SubagentsPanel agentId={AGENT_ID} agentName="Lead" changes={0} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("SubagentsPanel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("shows nothing while the agent has no subagents", async () => {
    fake.client.desks.subagents.mockResolvedValue({ subagents: [] });

    renderPanel();

    await vi.waitFor(() => {
      expect(fake.client.desks.subagents).toHaveBeenCalled();
    });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("lists subagents, opens a transcript and stops a working one", async () => {
    const user = userEvent.setup();
    fake.client.desks.subagents.mockResolvedValue({
      subagents: [
        subagent({}),
        subagent({
          conversationId: 4,
          parentConversationId: 2,
          name: "helper",
          status: "idle",
          task: "Check the tests",
        }),
      ],
    });
    fake.client.desks.subagentEvents.mockImplementation(() =>
      Promise.resolve(transcript()),
    );
    fake.client.desks.stopSubagent.mockResolvedValue(undefined);

    renderPanel();
    await user.click(
      await screen.findByRole("button", { name: "Subagents (2)" }),
    );

    expect(
      await screen.findByText("Started by subagent reviewer"),
    ).toBeVisible();
    expect(screen.getByText("Working · Small tier")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^reviewer/ }));
    expect(
      await screen.findByRole("list", { name: "Transcript of reviewer" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Stop" }));

    expect(fake.client.desks.stopSubagent).toHaveBeenCalledWith(
      { agentId: AGENT_ID, conversationId: 2 },
      expect.anything(),
    );
  });
});
