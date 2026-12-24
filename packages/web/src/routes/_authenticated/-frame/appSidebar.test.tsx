import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";

const fake = vi.hoisted(() => ({
  client: {
    desks: { attention: vi.fn() },
  },
  mobile: false,
  matched: [] as string[],
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@/lib/useSignOut", () => ({ useSignOut: () => () => {} }));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    activeOptions: _activeOptions,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to: string;
    activeOptions?: unknown;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useMatchRoute:
    () =>
    ({ to, fuzzy }: { to: string; fuzzy?: boolean }) =>
      fake.matched.some((path) =>
        fuzzy === true ? path === to || path.startsWith(`${to}/`) : path === to,
      ),
}));

const { AppSidebar } = await import("./AppSidebar");

function renderSidebar() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <SidebarProvider defaultOpen>
          <SidebarTrigger />
          <AppSidebar user={{ name: "Ann", email: "ann@example.com" }} />
        </SidebarProvider>
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("AppSidebar", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.matched = [];
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: fake.mobile,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    fake.client.desks.attention.mockResolvedValue({
      entries: ["a", "b", "c"].map((agentId) => ({ agentId })),
    });
  });

  it("counts agents that need attention on the Agents link only, with no Inbox link", async () => {
    fake.mobile = false;
    renderSidebar();

    expect(
      await screen.findByRole(
        "link",
        { name: "Agents, 3 need attention" },
        { timeout: 5000 },
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Skills" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Inbox/ })).toBeNull();
  });

  it("groups the pages by kind of work", async () => {
    fake.mobile = false;
    renderSidebar();
    const main = await screen.findByRole("navigation", { name: "Main" });
    expect(
      within(main)
        .getAllByRole("list")
        .map((list) =>
          within(list)
            .getAllByRole("link")
            .map((link) => link.getAttribute("href")),
        ),
    ).toEqual([
      ["/agents"],
      ["/scopes", "/skills", "/triggers"],
      ["/monitoring/system"],
      ["/settings/models"],
    ]);
  });

  it("keeps attention labels and the account menu in icon mode", async () => {
    fake.mobile = false;
    const user = userEvent.setup();
    renderSidebar();
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    const agents = await screen.findByRole("link", {
      name: "Agents, 3 need attention",
    });
    await user.hover(agents);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Agents, 3 need attention",
    );
    await user.click(screen.getByRole("button", { name: /Account: Ann/ }));
    expect(
      await screen.findByRole("menuitem", { name: "Sign out" }),
    ).toBeVisible();
  });

  it("counts agents that need attention in the mobile menu", async () => {
    fake.mobile = true;
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByRole("button", { name: /sidebar/i }));
    const menu = await screen.findByRole("navigation", { name: "Main" });

    expect(
      await within(menu).findByRole(
        "link",
        { name: "Agents, 3 need attention" },
        { timeout: 5000 },
      ),
    ).toBeVisible();
  });

  it("marks Agents as current on an agent's page", async () => {
    fake.mobile = false;
    fake.matched = ["/agents/0b0b0b0b-8b86-4011-b42d-00c04fc964ff"];
    renderSidebar();

    expect(
      await screen.findByRole(
        "link",
        { name: "Agents, 3 need attention" },
        { timeout: 5000 },
      ),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.queryByRole("link", { name: "Dashboard" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Scopes" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("keeps Settings as one global link while a Settings page is open", async () => {
    fake.mobile = false;
    fake.matched = ["/settings/secrets"];
    renderSidebar();
    expect(
      await screen.findByRole("link", { name: "Settings" }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("link", { name: "Secrets" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Integrations" })).toBeNull();
  });

  it("hides the Settings pages elsewhere", async () => {
    fake.mobile = false;
    fake.matched = ["/skills"];
    renderSidebar();

    await screen.findByRole("link", { name: "Settings" });
    expect(screen.queryByRole("link", { name: "Secrets" })).toBeNull();
  });
});
