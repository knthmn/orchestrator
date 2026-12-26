import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerDto } from "@/definitions/trigger.defn";

interface Search {
  q?: string;
  state?: string[];
  sort?: string;
  dir?: string;
}

const fake = vi.hoisted(() => ({
  search: {} as Search,
  navigate: vi.fn(),
  client: {
    triggers: {
      list: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      delete: vi.fn(),
    },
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
    useNavigate: () => fake.navigate,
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
  privateSecrets: [],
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

  const row = async (name: string) =>
    (await screen.findByRole("link", { name: new RegExp(`^${name}`) })).closest(
      "tr",
    ) as HTMLElement;
  const names = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map(
        (item) =>
          within(item).getAllByRole("link")[0]?.querySelector(".font-medium")
            ?.textContent,
      );
  const soon = new Date(Date.now() + 3_600_000);
  const later = new Date(Date.now() + 7_200_000);

  it("shows active and failing schedules by default, soonest first, without webhooks", async () => {
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({ id: "1", name: "failed-once", failing: true }),
        trigger({ id: "2", name: "later", nextRunAt: later }),
        trigger({ id: "3", name: "soon", nextRunAt: soon }),
        trigger({ id: "4", name: "paused", paused: true, nextRunAt: soon }),
        trigger({ id: "5", name: "finished", done: true }),
        trigger({ id: "6", name: "hook", kind: "webhook", schedule: null }),
      ],
    });
    renderPage();

    await row("soon");
    expect(names()).toEqual(["soon", "later", "failed-once"]);
    expect(
      within(await row("failed-once")).getByText("Not scheduled"),
    ).toBeVisible();
  });

  it("sorts by result and reverses on the second click", async () => {
    const user = userEvent.setup();
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({ id: "1", name: "sent", lastRunStatus: "delivered" }),
        trigger({ id: "2", name: "missed", lastRunStatus: "skipped" }),
      ],
    });
    const searched = (): Search => {
      const [options] = fake.navigate.mock.lastCall as [
        { search: Search | ((previous: Search) => Search) },
      ];
      return typeof options.search === "function"
        ? options.search(fake.search)
        : options.search;
    };
    const first = renderPage();
    await row("sent");
    await user.click(screen.getByRole("button", { name: "Result" }));
    expect(searched()).toMatchObject({ sort: "result" });
    fake.search = searched();
    first.unmount();

    renderPage();
    await row("sent");
    expect(names()).toEqual(["missed", "sent"]);
    await user.click(screen.getByRole("button", { name: "Result" }));
    expect(searched()).toMatchObject({ sort: "result", dir: "desc" });
  });

  it("shows paused and done schedules when the State filter is cleared", async () => {
    const user = userEvent.setup();
    fake.search = { state: [] };
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({ id: "1", name: "paused", paused: true, nextRunAt: soon }),
        trigger({ id: "2", name: "finished", done: true }),
      ],
    });
    renderPage();

    expect(within(await row("paused")).getByText("Paused")).toBeVisible();
    const finished = await row("finished");
    expect(within(finished).getByText("Done")).toBeVisible();
    await user.click(
      within(finished).getByRole("button", { name: "Actions for finished" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Delete" }),
    ).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Pause" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Resume" })).toBeNull();
  });

  it("drops a deleted trigger from the list", async () => {
    const user = userEvent.setup();
    fake.client.triggers.list
      .mockResolvedValueOnce({ triggers: [trigger({ nextRunAt: soon })] })
      .mockResolvedValue({ triggers: [] });
    fake.client.triggers.delete.mockResolvedValue({});
    renderPage();
    await user.click(
      within(await row("check-ci")).getByRole("button", {
        name: "Actions for check-ci",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    await user.click(
      await screen.findByRole("button", { name: "Delete trigger" }),
    );
    expect(
      await screen.findByText("Deleted the trigger check-ci."),
    ).toBeVisible();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByText("check-ci")).toBeNull();
  });

  it("resumes a one-off whose run failed and leaves its error to the trigger's page", async () => {
    const user = userEvent.setup();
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
    fake.client.triggers.resume.mockResolvedValue(trigger({}));
    renderPage();

    const failed = await row("check-ci");
    expect(within(failed).getAllByText("Failed")[0]).toBeVisible();
    expect(screen.queryByText(/api\.example\.com/)).toBeNull();
    await user.click(
      within(failed).getByRole("button", { name: "Actions for check-ci" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Resume" }));
    expect(fake.client.triggers.resume.mock.calls[0]?.[0]).toEqual({
      triggerId: trigger({}).id,
    });
  });

  it("names the trigger that could not be paused and drops the error once it is done", async () => {
    const user = userEvent.setup();
    fake.search = { state: [] };
    fake.client.triggers.list.mockResolvedValue({
      triggers: [trigger({ nextRunAt: soon })],
    });
    fake.client.triggers.pause.mockRejectedValue(new Error("offline"));
    renderPage();

    await user.click(
      within(await row("check-ci")).getByRole("button", {
        name: "Actions for check-ci",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Pause" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("check-ci could not be paused.");

    fake.client.triggers.list.mockResolvedValue({
      triggers: [trigger({ done: true })],
    });
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    expect(
      await within(await row("check-ci")).findByText("Done"),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names the first agent, counts the others and finds a trigger by any of them", async () => {
    fake.search = { q: "dev @ east" };
    const target = (agentId: string) => ({
      agentId,
      address: "0b0b0b",
      name: "Dev",
      archived: false,
    });
    const west = target("00000000-0000-4000-8000-000000000002");
    const east = target("00000000-0000-4000-8000-000000000003");
    fake.client.triggers.list.mockResolvedValue({
      triggers: [
        trigger({ id: "1", name: "both", targets: [west, east] }),
        trigger({ id: "2", name: "west-only", targets: [west] }),
      ],
    });
    renderPage();

    const both = await row("both");
    expect(
      (await within(both).findAllByRole("link", { name: "Dev @ West" }))[0],
    ).toBeVisible();
    expect(within(both).queryByRole("link", { name: "Dev @ East" })).toBeNull();
    expect(within(both).getAllByText("and 1 more agent")[0]).toBeVisible();
    expect(screen.queryByRole("link", { name: /^west-only/ })).toBeNull();
  });
});
