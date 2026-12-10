import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerDto } from "@/definitions/trigger.defn";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    secrets: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: {
      get: vi.fn(),
      runs: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      test: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    ...options,
    useParams: () => ({ triggerId: "00000000-0000-4000-8000-000000000010" }),
  }),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: "idle" }),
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

const { Route } = await import("../$triggerId");

const trigger = (overrides: Partial<TriggerDto>): TriggerDto => ({
  id: "00000000-0000-4000-8000-000000000010",
  scopeId: "00000000-0000-4000-8000-000000000001",
  name: "check-ci",
  kind: "schedule",
  schedule: { type: "once", runAt: "2026-12-09T12:30:00.000Z" },
  webhook: null,
  targets: [
    {
      agentId: "00000000-0000-4000-8000-000000000002",
      address: "0b0b0b",
      name: "Dev",
      archived: false,
    },
  ],
  message: "Check CI",
  handler: null,
  allowedHosts: [],
  secretKeys: [],
  state: null,
  paused: false,
  failing: false,
  done: true,
  nextRunAt: null,
  lastRunAt: new Date("2026-12-09T12:30:04Z"),
  lastRunStatus: "delivered",
  createdBy: { type: "agent", agentId: "a" },
  createdAt: new Date("2026-12-01T09:00:00Z"),
  ...overrides,
});

function renderPage() {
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

describe("Trigger page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.agents.list.mockResolvedValue({ agents: [] });
    fake.client.secrets.list.mockResolvedValue({ secrets: [] });
    fake.client.scopes.list.mockResolvedValue({ scopes: [] });
    fake.client.triggers.runs.mockResolvedValue({ runs: [] });
  });

  it("says a done trigger ran and offers no pause or resume", async () => {
    fake.client.triggers.get.mockResolvedValue(trigger({}));
    renderPage();

    const notice = await screen.findByText(/^Done: this one-off trigger ran/);
    expect(notice.textContent).toMatch(
      /^Done: this one-off trigger ran on .+ and will not run again\. To run it again, set a new time below and save\.$/,
    );
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Delete trigger" }),
    ).toBeVisible();
  });

  it("offers Resume on a done trigger that is also paused", async () => {
    fake.client.triggers.get.mockResolvedValue(
      trigger({ paused: true, lastRunAt: null }),
    );
    renderPage();

    const notice = await screen.findByText(/^Done: this one-off trigger ran/);
    expect(notice.textContent).toBe(
      "Done: this one-off trigger ran and will not run again. To run it again, resume it, then set a new time below and save.",
    );
    expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  });
});
