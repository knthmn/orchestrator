import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  search: {} as { q?: string; state?: string[]; page?: number },
  navigate: vi.fn(),
  client: {
    triggers: { list: vi.fn() },
    integrations: { list: vi.fn() },
    oauth: { apps: vi.fn() },
    scopes: { list: vi.fn() },
    agents: { list: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => fake.search,
    useNavigate: () => fake.navigate,
  }),
  Link: ({
    children,
    to,
    params,
    activeOptions: _activeOptions,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
    activeOptions?: unknown;
  }) => (
    <a
      href={Object.entries(params ?? {}).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
      {...props}
    >
      {children}
    </a>
  ),
}));
const { Route } = await import("../integrations/webhooks/index");

const webhook = (name: string, changes: object = {}) => ({
  id: name,
  kind: "webhook",
  name,
  targets: [{ agentId: "a1" }],
  paused: false,
  failing: false,
  lastRunAt: null,
  lastRunStatus: null,
  webhook: { signingState: "set", lastRequestAt: null },
  ...changes,
});

const requested = (status: string | null) => ({
  lastRunStatus: "failed",
  webhook: {
    signingState: "set",
    lastRequestAt: new Date(1000),
    lastRequestStatus: status,
  },
});

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });

function show(triggers: unknown[] | Error, client = newClient()) {
  if (triggers instanceof Error)
    fake.client.triggers.list.mockRejectedValue(triggers);
  else fake.client.triggers.list.mockResolvedValue({ triggers });
  const Page = Route.options.component as ComponentType;
  return render(
    <QueryClientProvider client={client}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

const table = () => screen.findByRole("table", { name: "Webhooks" });
const names = async () =>
  within(await table())
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("link")[0]?.textContent);

beforeEach(() => {
  vi.resetAllMocks();
  fake.search = {};
  fake.client.integrations.list.mockResolvedValue({ integrations: [] });
  fake.client.oauth.apps.mockResolvedValue({ apps: [] });
  fake.client.scopes.list.mockResolvedValue({
    scopes: [{ id: "s1", name: "Web Shop" }],
  });
  fake.client.agents.list.mockResolvedValue({
    agents: [
      { id: "a1", name: "Manager", scopeId: "s1" },
      { id: "a2", name: "Merger", scopeId: "s1" },
    ],
  });
});

it("lists failing webhooks first, then missing keys, and leaves schedules out", async () => {
  show([
    webhook("alpha"),
    webhook("beta", { paused: true }),
    webhook("daily", { kind: "schedule", webhook: null }),
    webhook("delta", {
      webhook: { signingState: "missing", lastRequestAt: null },
    }),
    webhook("omega", { failing: true }),
  ]);
  expect(await names()).toEqual(["omega", "delta", "alpha", "beta"]);
  const row = (name: string) =>
    screen.getByRole("row", { name: new RegExp(name) });
  expect(within(row("omega")).getByText("Failing")).toBeVisible();
  expect(within(row("delta")).getByText("Key missing")).toBeVisible();
  expect(within(row("beta")).getByText("Paused")).toBeVisible();
  expect(within(row("alpha")).queryByText(/Failing|missing|Paused/)).toBeNull();
  expect(screen.getByRole("link", { name: "omega" })).toHaveAttribute(
    "href",
    "/settings/integrations/webhooks/omega",
  );
});

it("shows every state of a webhook", async () => {
  show([
    webhook("alpha", {
      failing: true,
      paused: true,
      webhook: { signingState: "missing", lastRequestAt: null },
    }),
  ]);
  const shown = within(await table());
  for (const state of ["Failing", "Key missing", "Paused"])
    expect(shown.getByText(state)).toBeVisible();
});

it.each([
  ["Delivered", requested("delivered")],
  ["No messages", requested("empty")],
  ["Failed", requested("failed")],
  ["Delivering", requested(null)],
  ["None yet", {}],
])("shows the last request as %s", async (outcome, changes) => {
  show([webhook("alpha", changes)]);
  await table();
  const cell = screen.getAllByRole("cell")[2];
  expect(cell).toHaveTextContent(outcome);
});

it("finds webhooks by a woken agent and by state", async () => {
  const rows = [
    webhook("alpha"),
    webhook("beta", { targets: [{ agentId: "a1" }, { agentId: "a2" }] }),
    webhook("gamma", { targets: [{ agentId: "a2" }], paused: true }),
  ];
  fake.search = { q: "merger" };
  const { unmount } = show(rows);
  await screen.findAllByText("Merger");
  expect(await names()).toEqual(["beta", "gamma"]);
  unmount();
  fake.search = { state: ["paused"] };
  show(rows);
  expect(await names()).toEqual(["gamma"]);
});

it("offers all webhooks when nothing matches", async () => {
  fake.search = { q: "nothing" };
  show([webhook("alpha")]);
  await userEvent.click(
    await screen.findByRole("button", { name: "Show all webhooks" }),
  );
  expect(fake.navigate).toHaveBeenCalledWith({ search: {} });
});

it("shows 20 webhooks per page", async () => {
  fake.search = { page: 2 };
  show(
    Array.from({ length: 21 }, (_, index) =>
      webhook(`hook-${String(index).padStart(2, "0")}`),
    ),
  );
  expect(await names()).toEqual(["hook-20"]);
});

it("explains custom webhooks and offers a new one when there are none", async () => {
  show([]);
  expect(await screen.findByText("No custom webhooks yet.")).toBeVisible();
  expect(screen.getByRole("link", { name: "New webhook" })).toHaveAttribute(
    "href",
    "/settings/integrations/webhooks/new",
  );
  expect(screen.queryByRole("searchbox")).toBeNull();
});

it("offers a retry when the webhooks cannot be loaded", async () => {
  show(new Error("offline"));
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("The webhooks could not be loaded.");
  expect(within(alert).getByRole("button", { name: /retry/i })).toBeVisible();
  expect(screen.queryByText("No custom webhooks yet.")).toBeNull();
});

it("keeps the webhooks when they cannot be refreshed", async () => {
  const client = newClient();
  show([webhook("alpha")], client);
  await table();
  fake.client.triggers.list.mockRejectedValue(new Error("offline"));
  await client.invalidateQueries();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The webhooks could not be refreshed.",
  );
  expect(screen.getByRole("link", { name: "alpha" })).toBeVisible();
});
