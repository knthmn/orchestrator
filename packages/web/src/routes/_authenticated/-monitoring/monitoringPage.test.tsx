import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: {
    monitoring: { read: vi.fn() },
    scopes: { list: vi.fn() },
    agents: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@/components/monitoring/MetricGraph", () => ({
  MetricGraph: () => null,
}));

const { MonitoringPage } = await import("./MonitoringPage");

const ROOT = "00000000-0000-4000-8000-000000000001";

function renderPage(search: ComponentProps<typeof MonitoringPage>["search"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <MonitoringPage search={search} change={vi.fn()} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("MonitoringPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fake.client.monitoring.read.mockImplementation(() => new Promise(() => {}));
    fake.client.agents.list.mockResolvedValue({ agents: [] });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        {
          id: ROOT,
          parentId: null,
          name: "Organization",
          slug: "organization",
          color: "gray",
        },
      ],
    });
  });

  it("falls back to 24 hours for an incomplete custom range", async () => {
    renderPage({ range: "custom" });
    expect(
      screen.getByRole("button", { name: "Range: 24 hours" }),
    ).toBeVisible();
    await waitFor(() => {
      expect(fake.client.monitoring.read).toHaveBeenCalledWith(
        expect.objectContaining({ range: "24h" }),
        expect.anything(),
      );
    });
  });

  it("ignores unknown scopes in the link", async () => {
    renderPage({ scope: ["organization", "gone"] });
    await waitFor(() => {
      expect(fake.client.monitoring.read).toHaveBeenCalledWith(
        expect.objectContaining({ scopeIds: [ROOT] }),
        expect.anything(),
      );
    });
    expect(screen.queryByText("Scope unavailable")).toBeNull();
  });
});
