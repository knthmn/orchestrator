import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto, AgentTagCountDto } from "@/definitions/agent.defn";
import { POOL_IDS, TEST_POOLS } from "@/testModelPools";

const client = vi.hoisted(() => ({
  agents: { get: vi.fn(), listTags: vi.fn(), create: vi.fn(), update: vi.fn() },
  modelPools: { list: vi.fn() },
  scopes: { list: vi.fn() },
}));
vi.mock("@/lib/orpc", () => ({
  client,
  orpc: createTanstackQueryUtils(client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
  }: {
    params: { agentId: string };
    children: ReactNode;
  }) => <a href={`/agents/${params.agentId}`}>{children}</a>,
}));

mockElementSize();
const { AgentDialog } = await import("./AgentDialog");
const agent: AgentDto = {
  id: "00000000-0000-4000-8000-000000000001",
  address: "000001",
  name: "Planner",
  role: "",
  instructions: "",
  poolId: POOL_IDS.medium,
  kind: "plan",
  tags: ["planning"],
  createdByAgentId: "00000000-0000-4000-8000-000000000002",
  scopeId: "00000000-0000-4000-8000-000000000003",
  managesScope: false,
  administrator: false,
  administratorGrantedAt: null,
  administratorGrantedBy: null,
  viewLevel: "team",
  archivedAt: null,
  createdAt: new Date(0),
};

function setup(record?: AgentDto) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const tree = (agentRecord?: AgentDto) => (
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <AgentDialog agent={agentRecord} onClose={() => {}} />
      </ComponentTestingProvider>
    </QueryClientProvider>
  );
  const { rerender } = render(tree(record));
  return {
    user: userEvent.setup(),
    refresh: (next: AgentDto) => {
      rerender(tree(next));
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  client.modelPools.list.mockResolvedValue({ pools: TEST_POOLS });
  client.scopes.list.mockResolvedValue({ scopes: [] });
  client.agents.listTags.mockResolvedValue([{ tag: "ops", count: 4 }]);
  client.agents.create.mockResolvedValue(agent);
  client.agents.update.mockResolvedValue(agent);
});

describe("AgentDialog tags and creator", () => {
  it("retains new tags and text across suggestion loading, failure and retry", async () => {
    const first = Promise.withResolvers<AgentTagCountDto[]>();
    client.agents.listTags.mockReturnValueOnce(first.promise);
    const { user } = setup();
    expect(screen.getByText("Loading tag suggestions")).toBeInTheDocument();
    expect(screen.queryByText("Created by")).not.toBeInTheDocument();
    const input = screen.getByRole("textbox", { name: "Tags" });
    await user.type(screen.getByLabelText("Name"), " New agent ");
    await user.type(input, " Team:New {Enter}op");
    first.reject(new Error("unavailable"));
    const error = await screen.findByRole("alert");
    expect(error).toHaveTextContent("Tag suggestions could not be loaded.");
    await user.click(within(error).getByRole("button", { name: "Retry" }));
    const suggestion = await screen.findByRole("button", {
      name: /Add tag ops/,
    });
    expect(input).toHaveValue("op");
    expect(suggestion).toHaveTextContent("4");
    await user.click(suggestion);
    expect(client.agents.create).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Create agent" }));
    expect(client.agents.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "New agent", tags: ["team:new", "ops"] }),
      expect.anything(),
    );
  });

  it("links the read-only archived creator and sends an empty replacement list to clear tags", async () => {
    const creator = {
      ...agent,
      name: "Coordinator",
      id: agent.createdByAgentId,
      archivedAt: new Date(0),
    };
    client.agents.get
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValue(creator);
    const { user } = setup(agent);
    expect(screen.getByText("Created by")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Remove tag planning" }),
    );
    const error = await screen.findByRole("alert");
    expect(error).toHaveTextContent("The creator could not be loaded.");
    await user.click(within(error).getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("link", { name: "Coordinator" }),
    ).toHaveAttribute("href", `/agents/${agent.createdByAgentId}`);
    await user.click(screen.getByRole("button", { name: "Save agent" }));
    expect(client.agents.update).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: agent.id, tags: [] }),
      expect.anything(),
    );
    expect(client.agents.update.mock.calls[0]?.[0]).not.toHaveProperty(
      "createdByAgentId",
    );
  });

  it("omits unchanged tags after a concurrent rename or deletion", async () => {
    const initial = {
      ...agent,
      createdByAgentId: null,
      tags: ["planning", "ops"],
    };
    const { user, refresh } = setup(initial);
    await user.type(screen.getByLabelText("Role"), "Builds reports");
    await user.click(
      screen.getByRole("button", { name: "Remove tag planning" }),
    );
    await user.type(
      screen.getByRole("textbox", { name: "Tags" }),
      "Planning{Enter}",
    );
    refresh({ ...initial, tags: ["design"] });
    await user.click(screen.getByRole("button", { name: "Save agent" }));
    expect(client.agents.update).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: agent.id, role: "Builds reports" }),
      expect.anything(),
    );
    expect(client.agents.update.mock.calls[0]?.[0]).not.toHaveProperty("tags");
  });

  it("shows no creator for a person-created agent without fetching a record", async () => {
    setup({ ...agent, createdByAgentId: null });
    expect(screen.getByText("None")).toBeVisible();
    await screen.findByRole("button", { name: /Add tag ops/ });
    expect(client.agents.get).not.toHaveBeenCalled();
  });
});
