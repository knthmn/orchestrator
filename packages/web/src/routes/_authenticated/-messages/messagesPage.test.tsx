import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    messages: { list: vi.fn() },
  },
  search: {} as { agent?: string },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    ...options,
    useSearch: () => fake.search,
    useNavigate: () => vi.fn(),
  }),
  Link: ({
    children,
    to,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to: string;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

const { Route } = await import("../messages");

function renderMessages() {
  const Page = (Route as unknown as { component: ComponentType }).component;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("Messages page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.search = {};
    fake.client.agents.list.mockResolvedValue({ agents: [] });
    fake.client.messages.list.mockResolvedValue({ entries: [], next: null });
  });

  it("sends people to the Agents page when there are no messages", async () => {
    renderMessages();

    expect(
      await screen.findByRole("link", { name: "Choose an agent to write to" }),
    ).toHaveAttribute("href", "/agents");
  });
});
