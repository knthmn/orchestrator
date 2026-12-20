import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type {
  MessageLogDto,
  MessageLogEntryDto,
  MessageLogQuery,
} from "@/definitions/messageLog.defn";

import type { MessagesSearch } from "./search";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
    messages: {
      list: vi.fn<
        (input: MessageLogQuery, options?: unknown) => Promise<MessageLogDto>
      >(),
    },
  },
  search: {} as MessagesSearch,
  navigate:
    vi.fn<
      (options: {
        search: (previous: MessagesSearch) => MessagesSearch;
        replace?: boolean;
      }) => void
    >(),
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
    params,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to: string;
    params?: { agentId: string };
  }) => (
    <a href={params ? to.replace("$agentId", params.agentId) : to} {...props}>
      {children}
    </a>
  ),
}));

const { Route } = await import("../messages");

mockElementSize();

function renderMessages() {
  const Page = (Route as unknown as { component: ComponentType }).component;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { ...result, queryClient };
}

const agentId = "00000000-0000-4000-8000-000000000001";
const second = "00000000-0000-4000-8000-000000000002";
const current = {
  id: agentId,
  name: "Lead",
  scopeId: agentId,
  role: "",
  archivedAt: null,
};
const entry: MessageLogEntryDto = {
  id: "entry-1",
  time: new Date("2026-12-10T12:00:00Z"),
  from: {
    type: "external",
    id: "external-42",
    name: "Sam",
    integration: "github",
    known: false,
  },
  to: { type: "agent", id: agentId, name: "Lead" },
  agentId,
  text: "Check the build",
  quotes: [],
};

describe("Messages page", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  beforeEach(() => {
    vi.resetAllMocks();
    fake.search = {};
    fake.client.agents.list.mockResolvedValue({ agents: [current] });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        { id: agentId, name: "Design" },
        { id: second, name: "Build" },
      ],
    });
    fake.client.messages.list.mockResolvedValue({ entries: [], next: null });
  });

  it("keeps From and To distinct and expands a bounded long preview", async () => {
    const name = "Research assistant with an exceptionally long display name";
    fake.client.agents.list.mockResolvedValue({
      agents: [current, { ...current, id: second, name, scopeId: second }],
    });
    const text = "Review the complete synthetic regression notes. ".repeat(30);
    fake.client.messages.list.mockResolvedValue({
      entries: [{ ...entry, from: { type: "agent", id: second, name }, text }],
      next: null,
    });
    renderMessages();
    expect(await screen.findByText("From")).toBeVisible();
    expect(screen.getByText("To")).toBeVisible();
    expect(
      await screen.findByRole("link", { name: `${name} in Build` }),
    ).toHaveAttribute("href", `/agents/${second}`);
    const expand = screen.getByRole("button", {
      name: "Show the whole message",
    });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand.parentElement?.querySelector("p")).toHaveClass(
      "line-clamp-4",
    );
    await userEvent.click(expand);
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(expand.parentElement?.querySelector("p")).toHaveTextContent(
      text.trim(),
    );
  });

  it("sends people to the Agents page when there are no messages", async () => {
    renderMessages();

    expect(
      await screen.findByRole("link", { name: "Choose an agent to write to" }),
    ).toHaveAttribute("href", "/agents");
  });
  it("passes all URL filters to the server and links names to desks", async () => {
    fake.search = {
      agents: [agentId],
      scope: [agentId],
      sender: ["external"],
      q: "build",
      from: "2026-12-10T00:00:00Z",
      to: "2026-12-11T00:00:00Z",
    };
    fake.client.messages.list.mockResolvedValue({
      entries: [entry],
      next: null,
    });
    renderMessages();
    expect(
      await screen.findByRole("link", { name: "Lead in Design" }),
    ).toHaveAttribute("href", `/agents/${agentId}`);
    expect(
      screen.getByText("external user Sam (external-42) via github"),
    ).toBeVisible();
    expect(screen.queryByText("Open the chat")).toBeNull();
    expect(screen.getByRole("link", { name: "View desk" })).toBeInTheDocument();
    expect(fake.client.messages.list).toHaveBeenCalledWith(
      expect.objectContaining({
        agentIds: [agentId],
        scopeIds: [agentId],
        senderKinds: ["external"],
        search: "build",
        from: new Date("2026-12-10T00:00:00Z"),
        to: new Date("2026-12-11T00:00:00Z"),
      }),
      expect.anything(),
    );
  });

  it("offers Retry when the first request fails", async () => {
    fake.client.messages.list.mockRejectedValueOnce(new Error("offline"));
    renderMessages();
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("link", { name: "Choose an agent to write to" }),
    ).toBeVisible();
  });

  it("loads older entries on scroll and retains them after an older-page error", async () => {
    let intersect: IntersectionObserverCallback | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          intersect = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    fake.client.messages.list
      .mockResolvedValueOnce({ entries: [entry], next: "older" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({
        entries: [
          {
            ...entry,
            id: "entry-2",
            text: "Older message",
            time: new Date("2026-12-09T12:00:00Z"),
          },
        ],
        next: null,
      });
    renderMessages();
    await screen.findByText("Check the build");
    await waitFor(() => {
      expect(intersect).toBeDefined();
    });
    intersect?.(
      [{ isIntersecting: true }] as IntersectionObserverEntry[],
      {} as IntersectionObserver,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(screen.getByText("Check the build")).toBeVisible();
    expect(await screen.findByText("Older message")).toBeVisible();
    expect(fake.client.messages.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ before: "older" }),
      expect.anything(),
    );
  });

  it("has a keyboard-accessible older-messages fallback", async () => {
    fake.client.messages.list
      .mockResolvedValueOnce({ entries: [entry], next: "older" })
      .mockResolvedValueOnce({
        entries: [{ ...entry, id: "entry-2", text: "Older message" }],
        next: null,
      });
    renderMessages();
    fireEvent.click(
      await screen.findByRole("button", { name: "Load older messages" }),
    );
    expect(await screen.findByText("Older message")).toBeVisible();
  });
  it("lets the agent picker reveal archived agents", async () => {
    fake.client.agents.list.mockResolvedValue({
      agents: [
        {
          id: agentId,
          name: "Active agent",
          role: "",
          scopeId: agentId,
          archivedAt: null,
        },
        {
          id: "00000000-0000-4000-8000-000000000002",
          name: "Archived agent",
          role: "",
          scopeId: agentId,
          archivedAt: new Date(),
        },
      ],
    });
    renderMessages();
    await screen.findByRole("link", { name: "Choose an agent to write to" });
    fireEvent.click(screen.getByRole("combobox", { name: "Agents" }));
    expect(await screen.findByText("Active agent")).toBeVisible();
    expect(screen.queryByText("Archived agent")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Show archived" }));
    expect(await screen.findByText("Archived agent")).toBeVisible();
  });

  it("preserves acting-for names and quoted message contents", async () => {
    fake.client.messages.list.mockResolvedValue({
      entries: [
        {
          ...entry,
          from: {
            type: "agent",
            id: agentId,
            name: "Helper",
            actingFor: "Ann",
          },
          quotes: [
            {
              id: "m1",
              from: { type: "user", id: "ann", name: "Ann" },
              sentAt: entry.time,
              text: "Quoted request",
            },
          ],
        },
      ],
      next: null,
    });
    renderMessages();
    expect(
      await screen.findByRole("link", { name: "Lead in Design for Ann" }),
    ).toHaveAttribute("href", `/agents/${agentId}`);
    fireEvent.click(screen.getByText("Quotes 1 message"));
    expect(screen.getByText("Quoted request")).toBeVisible();
  });
  it("identifies archived senders and quotes by current scope and name", async () => {
    fake.client.agents.list.mockResolvedValue({
      agents: [
        current,
        { ...current, id: second, scopeId: second, archivedAt: new Date() },
      ],
    });
    const from = { ...entry.to, id: second, name: "Old local name" };
    fake.client.messages.list.mockResolvedValue({
      entries: [
        {
          ...entry,
          from,
          quotes: [
            { id: "m7", from, text: "Original message", sentAt: entry.time },
          ],
        },
      ],
      next: null,
    });
    renderMessages();
    expect(
      await screen.findByRole("link", { name: "Lead in Build" }),
    ).toHaveAttribute("href", `/agents/${second}`);
    expect(
      screen.getByRole("link", { name: "Lead in Design" }),
    ).toHaveAttribute("href", `/agents/${agentId}`);
    fireEvent.click(screen.getByText("Quotes 1 message"));
    expect(
      screen.getByText("Original message").closest("li"),
    ).toHaveTextContent("m7 from Lead in Build");
    expect(screen.queryByText(/Old local name/)).toBeNull();
  });
  it("preserves over-limit search text and suppresses the request", () => {
    const pasted = "x".repeat(1001);
    fake.search = { q: pasted };
    renderMessages();
    expect(
      screen.getByRole("searchbox", { name: "Search messages" }),
    ).toHaveValue(pasted);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Search must be 1,000 characters or fewer",
    );
    expect(
      screen.getByRole("searchbox", { name: "Search messages" }),
    ).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByRole("searchbox", { name: "Search messages" }),
    ).toHaveAttribute("aria-describedby", "messages-search-error");
    expect(fake.client.messages.list).not.toHaveBeenCalled();
    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search messages" }),
      { target: { value: `${pasted}y` } },
    );
    const navigation = fake.navigate.mock.calls.at(-1)?.[0];
    expect(navigation?.search(fake.search).q).toBe(`${pasted}y`);
  });

  it("refreshes relative bounds for a fresh query and shares them across its older pages", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    fake.search = { period: "last-hour" };
    const older = { ...entry, id: "older-entry", text: "Older message" };
    fake.client.messages.list
      .mockResolvedValueOnce({ entries: [entry], next: "older" })
      .mockResolvedValueOnce({ entries: [older], next: null })
      .mockResolvedValueOnce({ entries: [entry], next: "new-older" })
      .mockResolvedValueOnce({ entries: [older], next: null });
    const { queryClient } = renderMessages();
    const loadOlder = await screen.findByRole("button", {
      name: "Load older messages",
    });
    vi.setSystemTime(new Date("2026-12-10T13:00:00Z"));
    fireEvent.click(loadOlder);
    await screen.findByText("Older message");
    const first = fake.client.messages.list.mock.calls[0]?.[0];
    const second = fake.client.messages.list.mock.calls[1]?.[0];
    expect(first).toMatchObject({
      from: new Date("2026-12-10T11:00:00Z"),
      to: new Date("2026-12-10T12:00:00Z"),
    });
    expect(second).toMatchObject({
      from: new Date("2026-12-10T11:00:00Z"),
      to: new Date("2026-12-10T12:00:00Z"),
      before: "older",
    });
    vi.setSystemTime(new Date("2026-12-10T14:00:00Z"));
    await act(async () => {
      await queryClient.refetchQueries();
    });
    expect(fake.client.messages.list.mock.calls[2]?.[0]).toMatchObject({
      from: new Date("2026-12-10T13:00:00Z"),
      to: new Date("2026-12-10T14:00:00Z"),
      before: undefined,
    });
    expect(fake.client.messages.list.mock.calls[3]?.[0]).toMatchObject({
      from: new Date("2026-12-10T13:00:00Z"),
      to: new Date("2026-12-10T14:00:00Z"),
      before: "new-older",
    });
  });
  it("keeps cached messages visible when refresh fails and while Retry is pending", async () => {
    let finish: ((page: MessageLogDto) => void) | undefined;
    const refreshed = new Promise<MessageLogDto>((resolve) => {
      finish = resolve;
    });
    fake.client.messages.list
      .mockResolvedValueOnce({ entries: [entry], next: null })
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(refreshed);
    const { queryClient } = renderMessages();
    await screen.findByText("Check the build");
    await act(async () => {
      await queryClient.refetchQueries();
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The messages could not be refreshed.",
    );
    expect(screen.getByText("Check the build")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(screen.getByText("Check the build")).toBeVisible();
    finish?.({
      entries: [{ ...entry, id: "refreshed", text: "Refreshed message" }],
      next: null,
    });
    expect(await screen.findByText("Refreshed message")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
