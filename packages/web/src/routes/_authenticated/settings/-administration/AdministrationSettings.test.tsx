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
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";

import { AdministrationSettings } from "./AdministrationSettings";

const api = vi.hoisted(() => ({
  agents: { list: vi.fn(), setAdministrator: vi.fn() },
  scopes: { list: vi.fn() },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(api as never),
}));

mockElementSize();

const scope = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "general",
  name: "General",
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(),
} as const;

function agent(name: string, changes: Partial<AgentDto> = {}): AgentDto {
  return {
    id: crypto.randomUUID(),
    address: name.toLowerCase(),
    name,
    role: "",
    kind: "general",
    tags: [],
    createdByAgentId: null,
    instructions: "",
    poolId: "00000000-0000-4000-8000-0000000000a2",
    viewLevel: "team",
    scopeId: scope.id,
    managesScope: false,
    administrator: false,
    administratorGrantedAt: null,
    administratorGrantedBy: null,
    archivedAt: null,
    createdAt: new Date(),
    ...changes,
  };
}

function renderPage() {
  const root = createRootRoute();
  const page = createRoute({
    path: "/settings/administration",
    getParentRoute: () => root,
    component: AdministrationSettings,
  });
  const agentRoute = createRoute({
    path: "/agents/$agentId",
    getParentRoute: () => root,
  });
  const scopeRoute = createRoute({
    path: "/scopes/$scope",
    getParentRoute: () => root,
  });
  const router = createRouter({
    routeTree: root.addChildren([page, agentRoute, scopeRoute]),
    history: createMemoryHistory({
      initialEntries: ["/settings/administration"],
    }),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
}

const admin = agent("Admin", {
  administrator: true,
  administratorGrantedAt: new Date(),
  administratorGrantedBy: { kind: "person", id: "u1", name: "Ann" },
});
const worker = agent("Worker");
const retired = agent("Retired", { archivedAt: new Date() });

beforeEach(() => {
  vi.resetAllMocks();
  api.scopes.list.mockResolvedValue({ scopes: [scope] });
  api.agents.list.mockResolvedValue({
    agents: [admin, worker, retired],
    machines: [],
    activity: [],
  });
});

describe("Administration settings", () => {
  it("lists administrators with who granted them", async () => {
    renderPage();
    const table = await screen.findByRole("table", { name: "Administrators" });
    expect(
      within(table).getByRole("link", { name: "Admin in General" }),
    ).toBeVisible();
    expect(within(table).getByText("General")).toBeVisible();
    expect(within(table).queryByText("Worker")).toBeNull();
    expect(within(table).getByText(/Ann/)).toBeVisible();
  });

  it("grants administrator to a chosen active agent", async () => {
    const user = userEvent.setup();
    api.agents.setAdministrator.mockResolvedValue({
      ...worker,
      administrator: true,
    });
    renderPage();
    await user.click(
      await screen.findByRole("button", { name: "Grant administrator" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("combobox"));
    const search = await screen.findByRole("combobox", {
      name: "Search agents",
    });
    await user.type(search, "Retired");
    expect(
      within(await screen.findByRole("listbox")).queryAllByRole("option"),
    ).toHaveLength(0);
    await user.clear(search);
    await user.type(search, "Work");
    expect(
      within(await screen.findByRole("listbox")).getAllByRole("option"),
    ).toHaveLength(1);
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(
      within(dialog).getByRole("button", { name: "Grant administrator" }),
    );
    expect(api.agents.setAdministrator).toHaveBeenCalledWith(
      { agentId: worker.id, administrator: true },
      expect.anything(),
    );
    expect(
      await screen.findByText("Worker in General is now an administrator."),
    ).toBeInTheDocument();
  });

  it("revokes administrator after confirmation", async () => {
    const user = userEvent.setup();
    api.agents.setAdministrator.mockResolvedValue({
      ...admin,
      administrator: false,
    });
    renderPage();
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for Admin in General",
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Revoke administrator" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent(
      "Revoke administrator from Admin in General?",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Revoke administrator" }),
    );
    expect(api.agents.setAdministrator).toHaveBeenCalledWith(
      { agentId: admin.id, administrator: false },
      expect.anything(),
    );
    expect(
      await screen.findByText(
        "Admin in General is no longer an administrator.",
      ),
    ).toBeInTheDocument();
  });
});
