import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { DeskUpdate } from "@/definitions/desk.defn";
import type { SubagentDto } from "@/definitions/subagent.defn";
import { POOL_IDS, TEST_POOLS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    modelPools: { list: vi.fn() },
    desks: {
      subagents: vi.fn(),
      subagentUpdates: vi.fn(),
      subagentHistory: vi.fn(),
      stopSubagent: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", async () => {
  const { createTanstackQueryUtils } = await import("@orpc/tanstack-query");
  return {
    client: fake.client,
    orpc: createTanstackQueryUtils(fake.client as never),
  };
});

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    search,
    children,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    to: string;
    search?: (previous: object) => { subagent?: number };
    children: ReactNode;
  }) => {
    const { to, ...rest } = props;
    const subagent = search?.({}).subagent;
    return (
      <a
        href={
          search === undefined
            ? to
            : subagent === undefined
              ? "/"
              : `/?subagent=${String(subagent)}`
        }
        {...rest}
      >
        {children}
      </a>
    );
  },
}));

const { SubagentList, SubagentTranscript, SubagentUnavailable } =
  await import("./Subagents");
const { orpc } = await import("@/lib/orpc");

const AGENT_ID = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

const subagent = (overrides: Partial<SubagentDto>): SubagentDto => ({
  conversationId: 2,
  parentConversationId: 1,
  name: "reviewer",
  poolId: POOL_IDS.small,
  tools: ["read"],
  task: "Review the change",
  status: "working",
  spawnedAt: "2026-10-31T00:00:00.000Z",
  ...overrides,
});

const snapshot = (entries: unknown[], running = false): DeskUpdate =>
  ({
    reset: true,
    replace: true,
    hasEarlier: false,
    entries,
    live: running ? { run: { taskId: 1, inputs: [], turns: 0 } } : {},
    queue: [],
  }) as unknown as DeskUpdate;

async function* transcript(
  entries: unknown[],
  running = false,
  more: DeskUpdate[] = [],
): AsyncGenerator<DeskUpdate> {
  yield snapshot(entries, running);
  yield* more;
  await new Promise(() => {});
}

function renderWithClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryDefaults(orpc.modelPools.list.queryKey(), {
    staleTime: Infinity,
  });
  queryClient.setQueryData(orpc.modelPools.list.queryKey(), {
    pools: TEST_POOLS,
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{children}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("SubagentList", () => {
  it("marks failed subagents without changing transcript navigation", () => {
    renderWithClient(
      <SubagentList
        agentName="Lead"
        subagents={[subagent({ status: "failed" })]}
        selected={undefined}
      />,
    );
    expect(screen.getByText("Failed")).toHaveAttribute("data-state", "failed");
    expect(screen.getByRole("link", { name: /^reviewer/ })).toHaveAttribute(
      "href",
      "/?subagent=2",
    );
  });

  it("matches usage by conversation ID rather than name or row position", () => {
    renderWithClient(
      <SubagentList
        agentName="Lead"
        selected={undefined}
        subagents={[
          subagent({ conversationId: 2 }),
          subagent({ conversationId: 5, parentConversationId: 2 }),
        ]}
        usage={{
          parentTotalTokens: 100,
          subagents: [
            {
              conversationId: 5,
              inputTokens: 30,
              outputTokens: 10,
              share: 0.4,
            },
          ],
        }}
      />,
    );
    const rows = within(
      screen.getByRole("list", { name: "Subagents" }),
    ).getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Token usage unavailable");
    expect(rows[1]).toHaveTextContent("Input tokens30");
    expect(rows[1]).toHaveTextContent("Output tokens10");
    expect(rows[1]).toHaveTextContent("Share of total40%");
  });

  it("lists subagents under the one that started them, with status and links", () => {
    renderWithClient(
      <SubagentList
        agentName="Lead"
        selected={4}
        subagents={[
          subagent({
            conversationId: 4,
            parentConversationId: 2,
            name: "helper",
            status: "idle",
            task: "Check the tests",
            poolId: null,
          }),
          subagent({}),
        ]}
      />,
    );

    const links = within(
      screen.getByRole("list", { name: "Subagents" }),
    ).getAllByRole("link");
    expect(links).toHaveLength(2);
    const [reviewer, helper] = links;
    expect(reviewer).toHaveTextContent("reviewer");
    expect(reviewer).toHaveTextContent("Working");
    expect(reviewer).toHaveTextContent("Review the change");
    expect(reviewer).toHaveAccessibleDescription("Started by Lead");
    expect(reviewer?.parentElement).toHaveTextContent("Pool: Small");
    expect(reviewer).not.toHaveTextContent("Started by Lead");
    expect(reviewer).toHaveAttribute("href", "/?subagent=2");
    expect(reviewer).not.toHaveAttribute("aria-current");
    expect(helper).toHaveTextContent("helper");
    expect(helper).toHaveTextContent("Idle");
    expect(helper).toHaveTextContent("Started by subagent reviewer");
    expect(helper).toHaveAttribute("aria-current", "page");
  });
});

describe("SubagentTranscript", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("shows the transcript like the chat and stops a working subagent", async () => {
    const user = userEvent.setup();
    fake.client.desks.subagentUpdates.mockImplementation(() =>
      Promise.resolve(
        transcript(
          [
            {
              id: 3,
              conversationId: 2,
              kind: "pi.user",
              model: [
                { role: "user", content: "Review the change", timestamp: 0 },
              ],
            },
          ],
          true,
        ),
      ),
    );
    fake.client.desks.stopSubagent.mockResolvedValue(undefined);

    renderWithClient(
      <SubagentTranscript
        agentId={AGENT_ID}
        agentName="Lead"
        subagent={subagent({})}
        starter={undefined}
      />,
    );

    expect(screen.getByRole("heading", { name: "reviewer" })).toBeVisible();
    expect(screen.getByText("Started by Lead")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Return to main agent" }),
    ).toHaveAttribute("href", "/");
    const list = await screen.findByRole("list", {
      name: "Transcript of reviewer",
    });
    expect(within(list).getByText("Review the change")).toBeVisible();
    expect(screen.getByRole("status", { name: "" })).toHaveTextContent(
      "Working",
    );
    expect(screen.queryByLabelText("Your message")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Stop subagent" }));

    expect(fake.client.desks.stopSubagent).toHaveBeenCalledWith(
      { agentId: AGENT_ID, conversationId: 2 },
      expect.anything(),
    );
    await vi.waitFor(() => {
      expect(screen.getByRole("heading", { name: "reviewer" })).toHaveFocus();
    });
  });

  it("explains a subagent whose pool has no available model", async () => {
    fake.client.desks.subagentUpdates.mockImplementation(() =>
      Promise.resolve(
        transcript([], true, [
          {
            reset: false,
            replace: false,
            hasEarlier: false,
            entries: [],
            live: {
              runFailure: { taskId: 3, inputs: [8], reason: "no_model" },
            },
            queue: [],
          } as unknown as DeskUpdate,
        ]),
      ),
    );

    renderWithClient(
      <SubagentTranscript
        agentId={AGENT_ID}
        agentName="Lead"
        subagent={subagent({ status: "idle" })}
        starter={undefined}
      />,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "No answer: the subagent’s model pool has no available model.",
    );
    expect(alert).not.toHaveTextContent("send the message again");
  });

  it("says when the transcript has no messages yet", async () => {
    fake.client.desks.subagentUpdates.mockImplementation(() =>
      Promise.resolve(transcript([])),
    );

    renderWithClient(
      <SubagentTranscript
        agentId={AGENT_ID}
        agentName="Lead"
        subagent={subagent({ status: "idle", name: "helper" })}
        starter="reviewer"
      />,
    );

    expect(await screen.findByText("No messages yet.")).toBeVisible();
    expect(screen.getByText("Started by subagent reviewer")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop subagent" })).toBeNull();
  });

  it("says when the subagent no longer exists", async () => {
    fake.client.desks.subagentUpdates.mockRejectedValue(
      new ORPCError("NOT_FOUND", { status: 404 }),
    );

    renderWithClient(
      <SubagentTranscript
        agentId={AGENT_ID}
        agentName="Lead"
        subagent={subagent({})}
        starter={undefined}
      />,
    );

    expect(
      await screen.findByText("This subagent no longer exists."),
    ).toBeVisible();
  });

  it("says when the subagent did not stop", async () => {
    const user = userEvent.setup();
    fake.client.desks.subagentUpdates.mockImplementation(() =>
      Promise.resolve(transcript([], true)),
    );
    fake.client.desks.stopSubagent.mockRejectedValue(new Error("offline"));

    renderWithClient(
      <SubagentTranscript
        agentId={AGENT_ID}
        agentName="Lead"
        subagent={subagent({})}
        starter={undefined}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Stop subagent" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The subagent did not stop. Try again.",
    );
  });
});

describe("SubagentUnavailable", () => {
  it("offers the way back for a subagent that is gone", () => {
    renderWithClient(
      <SubagentUnavailable
        reason="missing"
        onRetry={() => {}}
        isRetrying={false}
      />,
    );

    expect(screen.getByText("This subagent no longer exists.")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Return to main agent" }),
    ).toHaveAttribute("href", "/");
  });
});
