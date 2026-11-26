import { ORPCError } from "@orpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { DeskEvent } from "@/definitions/desk.defn";
import type { SubagentDto } from "@/definitions/subagent.defn";

const fake = vi.hoisted(() => ({
  client: {
    desks: {
      openQuestions: vi.fn(() => Promise.resolve({ questions: [], total: 0 })),
      subagents: vi.fn(),
      subagentEvents: vi.fn(),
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

const AGENT_ID = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

const subagent = (overrides: Partial<SubagentDto>): SubagentDto => ({
  conversationId: 2,
  parentConversationId: 1,
  name: "reviewer",
  tier: "small",
  tools: ["read"],
  task: "Review the change",
  status: "working",
  spawnedAt: "2026-10-31T00:00:00.000Z",
  ...overrides,
});

const snapshot = (entries: unknown[], running = false): DeskEvent =>
  ({
    type: "snapshot",
    entries,
    ...(running ? { run: { inputs: [] } } : {}),
    tools: [],
    nestedTools: [],
    compactions: [],
    inbox: [],
    agent: {},
    usage: { models: {}, tools: {} },
  }) as unknown as DeskEvent;

async function* transcript(
  entries: unknown[],
  running = false,
  more: DeskEvent[] = [],
): AsyncGenerator<DeskEvent[]> {
  yield [snapshot(entries, running), ...more];
  await new Promise(() => {});
}

function renderWithClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{children}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("SubagentList", () => {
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
            tier: null,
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
    expect(reviewer).toHaveTextContent("Started by Lead · Small tier");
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
    fake.client.desks.subagentEvents.mockImplementation(() =>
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
    expect(screen.getByText("Started by Lead · Small tier")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Return to main agent" }),
    ).toHaveAttribute("href", "/");
    const list = await screen.findByRole("list", {
      name: "Transcript of reviewer",
    });
    expect(within(list).getByText("Review the change")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Working on an answer",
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

  it("explains a subagent whose tier has no model", async () => {
    fake.client.desks.subagentEvents.mockImplementation(() =>
      Promise.resolve(
        transcript([], false, [
          {
            type: "submission",
            record: {
              id: 8,
              conversationId: 2,
              type: "input",
              status: "unanswered",
              reason: "no_model",
            },
          } as unknown as DeskEvent,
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
      "No answer: the subagent’s model tier has no model.",
    );
    expect(alert).not.toHaveTextContent("send the message again");
  });

  it("says when the transcript has no messages yet", async () => {
    fake.client.desks.subagentEvents.mockImplementation(() =>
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
    expect(
      screen.getByText("Started by subagent reviewer · Small tier"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop subagent" })).toBeNull();
  });

  it("says when the subagent no longer exists", async () => {
    fake.client.desks.subagentEvents.mockRejectedValue(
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
    fake.client.desks.subagentEvents.mockImplementation(() =>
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
    renderWithClient(<SubagentUnavailable reason="missing" />);

    expect(screen.getByText("This subagent no longer exists.")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Return to main agent" }),
    ).toHaveAttribute("href", "/");
  });
});
