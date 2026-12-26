import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { TriggerDto, TriggerRunDto } from "@/definitions/trigger.defn";

const fake = vi.hoisted(() => ({
  navigate: vi.fn(),
  client: {
    agents: { list: vi.fn() },
    secrets: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: {
      get: vi.fn(),
      list: vi.fn(),
      history: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      test: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => fake.navigate,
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

const { TriggerDetails } = await import("./TriggerDetails");
const { orpc } = await import("@/lib/orpc");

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
  done: true,
  nextRunAt: null,
  lastRunAt: new Date("2026-12-09T12:30:04Z"),
  lastRunStatus: "delivered",
  lastRunError: null,
  createdBy: { type: "agent", agentId: "a" },
  createdAt: new Date("2026-12-01T09:00:00Z"),
  ...overrides,
});

const webhook = (
  overrides: Partial<NonNullable<TriggerDto["webhook"]>>,
): Partial<TriggerDto> => ({
  kind: "webhook",
  schedule: null,
  done: false,
  message: null,
  handler: "function handle() {}",
  webhook: {
    url: "https://example.test/hook",
    purpose: "Events",
    signingSecretKey: null,
    signing: "none",
    signingState: "unsigned",
    signingSecretDeleted: false,
    signingKeyGranted: false,
    maxBodyBytes: 1024,
    maxRequestsPerHour: 60,
    requestCount: 1,
    lastRequestAt: null,
    lastRequestStatus: null,
    ...overrides,
  },
});

const run = (overrides: Partial<TriggerRunDto>): TriggerRunDto => ({
  id: "run",
  status: "empty",
  event: {},
  error: null,
  messages: [],
  newState: null,
  log: [],
  response: null,
  startedAt: new Date("2026-12-09T12:30:00Z"),
  finishedAt: new Date("2026-12-09T12:30:01Z"),
  ...overrides,
});

function renderPage(value: TriggerDto, issuedKey?: string, staleTime = 0) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime },
      mutations: { retry: false },
    },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <TriggerDetails trigger={value} issuedKey={issuedKey} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

describe("Trigger page", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.agents.list.mockResolvedValue({ agents: [] });
    fake.client.secrets.list.mockResolvedValue({ secrets: [] });
    fake.client.scopes.list.mockResolvedValue({ scopes: [] });
    fake.client.triggers.history.mockResolvedValue({ entries: [], total: 0 });
  });

  it("offers a done trigger a new time but no pause or resume", async () => {
    renderPage(trigger({}));
    expect(
      screen.getByText("To run it again, set a new time in Edit."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Pause/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Resume/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(
      await screen.findByRole("menuitem", { name: "Delete trigger" }),
    ).toBeVisible();
  });

  it.each([
    ["schedule", {}, "Delete trigger", "/triggers"],
    [
      "webhook",
      webhook({}),
      "Delete webhook",
      "/settings/integrations/webhooks",
    ],
  ])(
    "returns to the list that holds a %s after deleting it",
    async (_kind, overrides, label, destination) => {
      fake.navigate.mockClear();
      fake.client.triggers.delete.mockResolvedValue({});
      renderPage(trigger(overrides));
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /actions/i }));
      await user.click(await screen.findByRole("menuitem", { name: label }));
      await user.click(await screen.findByRole("button", { name: label }));
      await waitFor(() => {
        expect(fake.navigate).toHaveBeenCalledWith({ to: destination });
      });
    },
  );

  it("forgets a deleted webhook and refreshes the lists after leaving its page", async () => {
    const user = userEvent.setup();
    const value = trigger(webhook({}));
    let leave = () => {};
    fake.navigate.mockReturnValue(
      new Promise<void>((resolve) => {
        leave = resolve;
      }),
    );
    fake.client.triggers.delete.mockResolvedValue({});
    const { queryClient } = renderPage(value);
    const detail = orpc.triggers.get.queryKey({
      input: { triggerId: value.id },
    });
    const list = orpc.triggers.list.queryKey();
    queryClient.setQueryData(detail, value);
    queryClient.setQueryData(list, { triggers: [value] });

    await user.click(screen.getByRole("button", { name: /actions/i }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Delete webhook" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Delete webhook" }),
    );
    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalled();
    });
    expect(queryClient.getQueryData(detail)).toBeDefined();
    expect(queryClient.getQueryState(list)?.isInvalidated).toBe(false);

    leave();
    await waitFor(() => {
      expect(queryClient.getQueryState(list)?.isInvalidated).toBe(true);
    });
    expect(queryClient.getQueryData(detail)).toBeUndefined();
  });

  it("offers no edit for a trigger that an agent owns", () => {
    renderPage(trigger({ owner: { agentId: "a", name: "Dev" } as never }));
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.getAllByText("Belongs to")[0]).toBeVisible();
  });

  it("says that nobody can edit a webhook that an agent owns", async () => {
    renderPage(
      trigger({
        ...webhook({}),
        owner: { agentId: "a", name: "Dev" } as never,
      }),
    );
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "About Belongs to" }),
    );
    expect(await screen.findByText(/Nobody can edit it/)).toBeVisible();
    expect(screen.queryByText(/Only this agent can edit/)).toBeNull();
  });

  it("shows a generated key once, with the address", () => {
    const view = renderPage(
      trigger(webhook({ signing: "private", signingState: "set" })),
      "generated-key",
    );
    expect(screen.getByLabelText("Signing key")).toHaveValue("generated-key");
    expect(screen.getByText(/^Copy it now/)).toBeVisible();
    view.unmount();
    renderPage(trigger(webhook({ signing: "private", signingState: "set" })));
    expect(screen.queryByText(/^Copy it now/)).toBeNull();
  });

  it("says that requests are refused while the key is missing", () => {
    renderPage(
      trigger(webhook({ signing: "private", signingState: "missing" })),
    );
    expect(screen.getAllByText("Key missing")[0]).toBeVisible();
    expect(
      screen.getByText("Requests are refused until you add the signing key."),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Add key" })).toBeVisible();
  });

  it("filters the history and opens the failed run", async () => {
    const failed = run({ status: "failed", error: "boom" });
    fake.client.triggers.history.mockResolvedValue({
      entries: [
        { id: "run", at: failed.startedAt, run: failed, request: null },
      ],
      total: 1,
    });
    renderPage(trigger({ done: false, failing: true, lastRunError: "boom" }));
    expect(
      await screen.findByRole("button", { name: /^Show details/ }),
    ).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(screen.getByRole("radio", { name: "Failed" }));
    await waitFor(() => {
      expect(fake.client.triggers.history.mock.calls.at(-1)?.[0]).toMatchObject(
        { results: ["failed"], page: 1 },
      );
    });
  });

  it("goes to a failed run that is not on the first page", async () => {
    const failed = run({ status: "failed", error: "boom" });
    const entry = (id: string, value: TriggerRunDto) => ({
      id,
      at: value.startedAt,
      run: value,
      request: null,
    });
    fake.client.triggers.history.mockImplementation(
      ({ results }: { results?: string[] }) =>
        Promise.resolve(
          results === undefined
            ? {
                entries: [entry("skip", run({ status: "skipped" }))],
                total: 21,
              }
            : { entries: [entry("fail", failed)], total: 1 },
        ),
    );
    renderPage(trigger({ done: false, failing: true, lastRunError: "boom" }));
    expect(
      await screen.findByRole("button", { name: /^Show details Skipped/ }),
    ).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(
      screen.getByRole("button", { name: "Go to failed run" }),
    );
    const details = await screen.findByRole("button", {
      name: /^Show details Failed/,
    });
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(details).toHaveFocus();
    expect(screen.getByRole("radio", { name: "Failed" })).toBeChecked();
  });

  it("opens the newest failed run on a second jump", async () => {
    const user = userEvent.setup();
    const entry = (id: string, error: string) => ({
      id,
      at: new Date("2026-12-09T12:30:00Z"),
      run: run({ id, status: "failed", error }),
      request: null,
    });
    const entries = [entry("old", "old failure")];
    fake.client.triggers.history.mockImplementation(() =>
      Promise.resolve({ entries: [...entries], total: entries.length }),
    );
    renderPage(
      trigger({ done: false, failing: true, lastRunError: "boom" }),
      undefined,
      60_000,
    );
    const jump = await screen.findByRole("button", {
      name: "Go to failed run",
    });
    await user.click(jump);
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /^Show details Failed/ }),
      ).toHaveFocus();
    });
    entries.unshift(entry("new", "new failure"));
    await user.click(jump);
    await waitFor(() => {
      expect(
        screen.getAllByRole("button", { name: /^Show details Failed/ })[0],
      ).toHaveFocus();
    });
    const [newest, older] = screen.getAllByRole("button", {
      name: /^Show details Failed/,
    });
    expect(newest).toHaveAttribute("aria-expanded", "true");
    expect(older).toHaveAttribute("aria-expanded", "false");
  });

  it("leaves focus alone when the filter changes before the failed run loads", async () => {
    const user = userEvent.setup();
    const failed = {
      id: "fail",
      at: new Date("2026-12-09T12:30:00Z"),
      run: run({ status: "failed", error: "boom" }),
      request: null,
    };
    const pending = Promise.withResolvers<unknown>();
    fake.client.triggers.history.mockImplementation(
      ({ results }: { results?: string[] }) =>
        results === undefined
          ? Promise.resolve({ entries: [failed], total: 1 })
          : pending.promise,
    );
    renderPage(trigger({ done: false, failing: true, lastRunError: "boom" }));
    await user.click(
      await screen.findByRole("button", { name: "Go to failed run" }),
    );
    const all = screen.getByRole("radio", { name: "All" });
    await user.click(all);
    pending.resolve({ entries: [failed], total: 1 });
    expect(
      await screen.findByRole("button", { name: /^Show details Failed/ }),
    ).toBeVisible();
    expect(all).toHaveFocus();
  });

  it("tests a stored request again after a failure", async () => {
    const user = userEvent.setup();
    const at = new Date("2026-12-09T12:30:00Z");
    fake.client.triggers.history.mockResolvedValue({
      entries: [
        {
          id: "stored-request",
          at,
          run: run({ response: { status: 401, headers: [], body: "" } }),
          request: {
            id: "stored-request",
            receivedAt: at,
            method: "POST",
            query: "",
            headers: [],
            bodySize: 5,
            bodyText: "hello",
            bodyCut: false,
            runStatus: "empty",
            runId: "run",
          },
        },
      ],
      total: 1,
    });
    fake.client.triggers.test
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        messages: [],
        error: null,
        newState: null,
        log: [],
        response: null,
      });
    renderPage(trigger(webhook({})));
    expect(await screen.findByText("No messages, answered 401")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Show details/ }));
    await user.click(
      screen.getByRole("button", { name: "Test with this request" }),
    );
    await user.click(screen.getByRole("button", { name: "Run test" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(fake.client.triggers.test).toHaveBeenCalledTimes(2);
    });
    for (const [sent] of fake.client.triggers.test.mock.calls)
      expect(sent).toHaveProperty("requestId", "stored-request");
  });
});
