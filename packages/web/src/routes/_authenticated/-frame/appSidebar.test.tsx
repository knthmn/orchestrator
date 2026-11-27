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
    desks: { openQuestions: vi.fn() },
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
        <SidebarProvider>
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
    fake.client.desks.openQuestions.mockResolvedValue({
      questions: [],
      total: 3,
    });
  });

  it("counts open questions on the Agents and Inbox links of the rail, and nowhere else", async () => {
    fake.mobile = false;
    renderSidebar();

    expect(
      await screen.findByRole("link", { name: "Agents, 3 open questions" }),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Inbox, 3 open questions" }),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Memory" })).toBeVisible();
  });

  it("counts open questions in the mobile menu", async () => {
    fake.mobile = true;
    const user = userEvent.setup();
    renderSidebar();

    await user.click(screen.getByRole("button", { name: /sidebar/i }));
    const menu = await screen.findByRole("navigation", { name: "Main" });

    expect(
      await within(menu).findByRole("link", {
        name: "Agents, 3 open questions",
      }),
    ).toBeVisible();
    expect(
      within(menu).getByRole("link", { name: "Inbox, 3 open questions" }),
    ).toBeVisible();
    expect(within(menu).getByRole("link", { name: "Memory" })).toBeVisible();
  });

  it("has no entry for the default agent", async () => {
    fake.mobile = false;
    renderSidebar();

    await screen.findByRole("link", { name: "Agents, 3 open questions" });
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).not.toContain("/agents/default");
  });

  it("marks Agents as current on the default agent's page", async () => {
    fake.mobile = false;
    fake.matched = ["/agents/default"];
    renderSidebar();

    expect(
      await screen.findByRole("link", { name: "Agents, 3 open questions" }),
    ).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current",
    );
  });
});
