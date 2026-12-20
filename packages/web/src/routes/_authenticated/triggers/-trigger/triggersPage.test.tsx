import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerDto } from "@/definitions/trigger.defn";

const fake = vi.hoisted(() => ({
  search: {} as { owner?: string[]; q?: string; state?: string[] },
  client: {
    triggers: { list: vi.fn(), pause: vi.fn(), resume: vi.fn() },
    scopes: { list: vi.fn() },
    agents: { list: vi.fn() },
  },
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
    params: _params,
    search: _search,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to: string;
    params?: unknown;
    search?: unknown;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

const { Route } = await import("../index");

const trigger = (overrides: Partial<TriggerDto>): TriggerDto => ({
  id: "00000000-0000-4000-8000-000000000010",
  owner: null,
  unusableKeys: [],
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
  done: false,
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: null,
  lastRunError: null,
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

describe("Triggers page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.search = {};
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        { id: "west", name: "West" },
        { id: "east", name: "East" },
      ],
    });
    fake.client.agents.list.mockResolvedValue({
      agents: [
        {
          id: "00000000-0000-4000-8000-000000000002",
          name: "Dev",
          scopeId: "west",
        },
        {
          id: "00000000-0000-4000-8000-000000000003",
          name: "Dev",
          scopeId: "east",
        },
      ],
    });
  });

  it("marks a done one-off trigger and offers no pause or resume for it", async () => {
    const user = userEvent.setup();
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({
          done: true,
          lastRunAt: new Date("2026-12-09T12:30:04Z"),
          lastRunStatus: "delivered",
        }),
      ],
    });
    renderPage();

    const row = (
      await screen.findByRole("link", { name: /^check-ci/ })
    ).closest("tr") as HTMLElement;
    expect(within(row).getByText("Done", { selector: "span" })).toBeVisible();
    expect(
      await within(row).findByRole("link", { name: "Dev in West" }),
    ).toBeVisible();
    expect(within(row).getByText("Not scheduled")).toBeVisible();

    await user.click(
      within(row).getByRole("button", { name: "Trigger actions" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Delete trigger" }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Resume" })).toBeNull();
  });

  it("shows the next run of a one-off trigger that has not run yet", async () => {
    fake.client.triggers.list.mockResolvedValue({
      triggers: [trigger({ nextRunAt: new Date("2026-12-09T18:00:00Z") })],
    });
    renderPage();

    const row = (
      await screen.findByRole("link", { name: /^check-ci/ })
    ).closest("tr") as HTMLElement;
    expect(within(row).queryByText("Done")).toBeNull();
    expect(
      within(row).getByRole("button", { name: /Pause check-ci/ }),
    ).toBeVisible();
  });

  it("offers Resume for a one-off trigger whose run failed", async () => {
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({
          failing: true,
          lastRunError: "Host api.example.com is not allowed",
          lastRunAt: new Date("2026-12-09T12:30:04Z"),
          lastRunStatus: "failed",
        }),
      ],
    });
    renderPage();

    const row = (
      await screen.findByRole("link", { name: /^check-ci/ })
    ).closest("tr") as HTMLElement;
    expect(
      within(row).getByText("Host api.example.com is not allowed"),
    ).toBeVisible();
    expect(within(row).queryByText("Done", { selector: "span" })).toBeNull();
    expect(
      within(row).getByRole("button", { name: "Resume check-ci" }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Pause" })).toBeNull();
  });

  it("drops the pause error once the trigger turns out to be done", async () => {
    const user = userEvent.setup();
    fake.client.triggers.list
      .mockResolvedValueOnce({
        triggers: [trigger({ nextRunAt: new Date("2026-12-09T12:30:00Z") })],
      })
      .mockResolvedValue({
        triggers: [
          trigger({
            done: true,
            lastRunAt: new Date("2026-12-09T12:30:04Z"),
            lastRunStatus: "delivered",
          }),
        ],
      });
    fake.client.triggers.pause.mockRejectedValue(
      new ORPCError("TRIGGER_DONE", { defined: true, status: 409 }),
    );
    renderPage();

    const row = (
      await screen.findByRole("link", { name: /^check-ci/ })
    ).closest("tr") as HTMLElement;
    await user.click(
      within(row).getByRole("button", { name: "Pause check-ci" }),
    );

    expect(
      await within(row).findByText("Done", { selector: "span" }),
    ).toBeVisible();
    expect(
      screen.queryByText("The trigger could not be paused. Try again."),
    ).toBeNull();
  });
  it("filters by whom a trigger belongs to and combines state and search filters", async () => {
    fake.search = { owner: ["agents"], state: ["failing"], q: "dev in east" };
    const ops = {
      agentId: "00000000-0000-4000-8000-000000000003",
      address: "0c0c0c",
      name: "Ops",
      archived: false,
    };
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({
          id: "agent-failure",
          owner: ops,
          name: "release-agent",
          failing: true,
          lastRunError: "API unavailable",
        }),
        trigger({
          id: "agent-active",
          owner: ops,
          name: "release-active",
        }),
        trigger({ id: "people", name: "release-people", failing: true }),
      ],
    });
    renderPage();
    const row = (
      await screen.findByRole("link", { name: /^release-agent/ })
    ).closest("tr") as HTMLElement;
    expect(screen.getByText("API unavailable")).toBeVisible();
    expect(
      within(row).getByRole("link", { name: "Dev in East" }),
    ).toBeVisible();
    expect(
      within(row).getByRole("link", { name: "Dev in West" }),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: /^release-active/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /^release-people/ })).toBeNull();
  });
});
