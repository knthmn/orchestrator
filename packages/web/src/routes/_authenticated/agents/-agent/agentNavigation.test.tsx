import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import { orpc } from "@/lib/orpc";
import { POOL_IDS, TEST_POOLS } from "@/testModelPools";

import { Route } from "../$agentId";

const api = vi.hoisted(() => ({
  integrations: {
    list: vi.fn(() => Promise.resolve({ integrations: [] })),
  },
  agents: {
    create: vi.fn(),
    resetMachine: vi.fn(),
    archive: vi.fn(),
    revive: vi.fn(),
    update: vi.fn(),
    listTags: vi.fn(),
    get: vi.fn(),
    list: vi.fn(),
  },
  reminders: { list: vi.fn(() => Promise.resolve({ reminders: [] })) },
  triggers: { list: vi.fn(() => Promise.resolve({ triggers: [] })) },
  desks: { subagentUsage: vi.fn(), subagents: vi.fn() },
  modelPools: { list: vi.fn() },
  monitoring: { read: vi.fn(() => new Promise(() => {})) },
  scopes: { list: vi.fn() },
}));
vi.mock("@/lib/orpc", () => ({
  client: api,
  orpc: createTanstackQueryUtils(api as never),
}));
vi.mock("@/lib/authClient", () => ({
  authClient: { useSession: () => ({ data: null }) },
}));
vi.mock("@/components/agent-chat/AgentChat", () => ({
  AgentChat: () => null,
}));
vi.mock("@/hooks/useDeskChat", () => ({
  useDeskChat: () => ({ state: { entries: [] } }),
}));
vi.mock("@/components/agent-chat/AttentionBanner", () => ({
  AttentionBanner: () => null,
}));

mockElementSize();

it("discards the child's dirty editor when following its link to a cached creator", async () => {
  const creator: AgentDto = {
    id: "00000000-0000-4000-8000-000000000001",
    address: "000001",
    name: "Coordinator",
    role: "Coordinates work",
    instructions: "",
    poolId: POOL_IDS.medium,
    kind: "coordinate",
    tags: ["lead"],
    createdByAgentId: null,
    scopeId: "00000000-0000-4000-8000-000000000003",
    managesScope: false,
    administrator: false,
    administratorGrantedAt: null,
    administratorGrantedBy: null,
    viewLevel: "team",
    archivedAt: new Date(0),
    createdAt: new Date(0),
  };
  const child = {
    ...creator,
    id: "00000000-0000-4000-8000-000000000002",
    address: "000002",
    name: "Planner",
    role: "Plans work",
    tags: ["planning"],
    createdByAgentId: creator.id,
    archivedAt: null,
  };
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  api.agents.get.mockImplementation(({ agentId }: { agentId: string }) =>
    Promise.resolve(agentId === creator.id ? creator : child),
  );
  api.agents.update.mockResolvedValue(creator);
  for (const record of [child, creator]) {
    queryClient.setQueryData(
      orpc.agents.get.queryKey({ input: { agentId: record.id } }),
      record,
    );
  }
  api.agents.list.mockResolvedValue({
    agents: [child, creator],
    machines: [],
    activity: [],
  });
  api.agents.listTags.mockResolvedValue([]);
  api.modelPools.list.mockResolvedValue({ pools: TEST_POOLS });
  api.scopes.list.mockResolvedValue({ scopes: [] });
  api.desks.subagents.mockResolvedValue({ subagents: [] });
  api.desks.subagentUsage.mockResolvedValue({
    parentTotalTokens: 0,
    subagents: [],
  });
  const root = createRootRoute();
  const auth = createRoute({
    id: "_authenticated",
    getParentRoute: () => root,
  });
  Object.assign(Route.options, {
    path: "/agents/$agentId",
    getParentRoute: () => auth,
    head: () => ({}),
  });
  const history = createMemoryHistory({
    initialEntries: [`/agents/${child.id}`],
  });
  const router = createRouter({
    history,
    routeTree: root.addChildren([auth.addChildren([Route])]),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  const user = userEvent.setup();
  async function edit(name: string) {
    await user.click(
      await screen.findByRole("button", { name: "Agent actions" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit agent" }),
    );
    return within(await screen.findByRole("dialog", { name: `Edit ${name}` }));
  }
  const childDialog = await edit(child.name);
  await user.type(
    childDialog.getByRole("textbox", { name: "Role" }),
    " locally",
  );
  await user.type(
    childDialog.getByRole("textbox", { name: "Tags" }),
    "private-draft{Enter}",
  );
  await user.click(childDialog.getByRole("link", { name: creator.name }));
  await screen.findByRole("heading", { name: creator.name });
  expect(history.location.pathname).toBe(`/agents/${creator.id}`);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(api.agents.update).not.toHaveBeenCalled();
  const creatorDialog = await edit(creator.name);
  expect(creatorDialog.getByRole("textbox", { name: "Role" })).toHaveValue(
    creator.role,
  );
  expect(
    creatorDialog.getByRole("button", { name: "Remove tag lead" }),
  ).toBeVisible();
  expect(
    creatorDialog.queryByRole("button", { name: "Remove tag private-draft" }),
  ).not.toBeInTheDocument();
  await user.click(creatorDialog.getByRole("button", { name: "Save agent" }));
  expect(api.agents.update).toHaveBeenCalledOnce();
  expect(api.agents.update).toHaveBeenCalledWith(
    expect.objectContaining({
      agentId: creator.id,
      name: creator.name,
      role: creator.role,
    }),
    expect.anything(),
  );
  expect(api.agents.update.mock.calls[0]?.[0]).not.toHaveProperty("tags");
});
