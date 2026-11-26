import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { SubagentListDto } from "@/definitions/subagent.defn";

const fake = vi.hoisted(() => ({
  client: {
    agents: {
      create: vi.fn(),
      update: vi.fn(),
      archive: vi.fn(),
      revive: vi.fn(),
      markRead: vi.fn(() => Promise.resolve(null)),
      list: vi.fn(() => Promise.resolve({ agents: [], unread: [] })),
    },
    scopes: {
      list: vi.fn(() =>
        Promise.resolve({
          scopes: [
            {
              id: "00000000-0000-4000-8000-000000000001",
              parentId: null,
              slug: "organization",
              name: "Organization",
              createdAt: new Date(0),
            },
            {
              id: "00000000-0000-4000-8000-000000000002",
              parentId: "00000000-0000-4000-8000-000000000001",
              slug: "team-a",
              name: "Team A",
              createdAt: new Date(0),
            },
          ],
        }),
      ),
    },
    desks: {
      openQuestions: vi.fn(() => Promise.resolve({ questions: [], total: 0 })),
      events: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      subagents: vi.fn((): Promise<SubagentListDto> =>
        Promise.resolve({ subagents: [] }),
      ),
      subagentEvents: vi.fn(),
      stopSubagent: vi.fn(),
      questions: vi.fn(() => Promise.resolve({ questions: [], total: 0 })),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
    ...props
  }: Omit<ComponentProps<"a">, "href"> & {
    to: string;
    search?: (previous: object) => { subagent?: number };
    children: ReactNode;
  }) => {
    const subagent = search?.({}).subagent;
    return (
      <a
        href={subagent === undefined ? to : `?subagent=${String(subagent)}`}
        {...props}
      >
        {children}
      </a>
    );
  },
}));

const { AgentDialog } = await import("./AgentDialog");
const { AgentPage } = await import("./AgentPage");

const agent: AgentDto = {
  id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  slug: "web-dev",
  name: "Web Dev",
  role: "Builds the web app",
  instructions: "Run the tests.",
  tier: "medium",
  scopeId: "00000000-0000-4000-8000-000000000001",
  managesScope: false,
  archivedAt: null,
  createdAt: new Date(0),
};

function renderWithClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <ComponentTestingProvider>{children}</ComponentTestingProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("AgentDialog", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("asks for a name before it creates an agent", async () => {
    const user = userEvent.setup();
    renderWithClient(<AgentDialog onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Create agent" }));

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("Enter a name for the agent.")).toBeVisible();
    expect(fake.client.agents.create).not.toHaveBeenCalled();
  });

  it("creates an agent", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    fake.client.agents.create.mockResolvedValue(agent);
    renderWithClient(<AgentDialog onClose={() => {}} onSaved={onSaved} />);

    await user.type(screen.getByLabelText("Name"), " Web Dev ");
    await user.type(screen.getByLabelText("Role"), "Builds the web app");
    await chooseOption(user, screen.getByLabelText("Model tier"), "Large");
    await vi.waitFor(() => {
      expect(screen.getByLabelText("Scope")).toBeEnabled();
    });
    await chooseOption(user, screen.getByLabelText("Scope"), "Team A");
    await user.type(screen.getByLabelText("Instructions"), "Run the tests.");
    await user.click(screen.getByRole("button", { name: "Create agent" }));

    expect(fake.client.agents.create).toHaveBeenCalledWith(
      {
        name: "Web Dev",
        role: "Builds the web app",
        instructions: "Run the tests.",
        tier: "large",
        scopeId: "00000000-0000-4000-8000-000000000002",
      },
      expect.anything(),
    );
    await vi.waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(agent);
    });
  });

  it("checks the role length and focuses the field", async () => {
    const user = userEvent.setup();
    renderWithClient(<AgentDialog onClose={() => {}} />);

    await user.type(screen.getByLabelText("Name"), "Web Dev");
    await user.click(screen.getByLabelText("Role"));
    await user.paste("x".repeat(101));
    await user.click(screen.getByRole("button", { name: "Create agent" }));

    expect(screen.getByLabelText("Role")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText("Role")).toHaveFocus();
    expect(
      screen.getByText("Shorten the role to 100 characters or fewer."),
    ).toBeVisible();
    expect(fake.client.agents.create).not.toHaveBeenCalled();
  });

  it("shows a taken name next to the name field", async () => {
    const user = userEvent.setup();
    fake.client.agents.update.mockRejectedValue(
      new ORPCError("NAME_TAKEN", { defined: true }),
    );
    renderWithClient(<AgentDialog agent={agent} onClose={() => {}} />);

    await user.click(screen.getByRole("button", { name: "Save agent" }));

    expect(
      await screen.findByText(
        "Another agent already has this name. Choose another name.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });
});

describe("AgentPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.desks.events.mockReturnValue(new Promise(() => {}));
  });

  it("archives an agent after confirmation", async () => {
    const user = userEvent.setup();
    fake.client.agents.archive.mockResolvedValue({
      ...agent,
      archivedAt: new Date(),
    });
    renderWithClient(<AgentPage agent={agent} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Archive agent" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive agent" }),
    );

    expect(fake.client.agents.archive).toHaveBeenCalledWith(
      { agentId: agent.id },
      expect.anything(),
    );
  });

  it("marks the desk as read when it opens", async () => {
    fake.client.agents.markRead.mockResolvedValue(null);
    renderWithClient(<AgentPage agent={agent} />);

    await vi.waitFor(() => {
      expect(fake.client.agents.markRead).toHaveBeenCalledWith({
        agentId: agent.id,
      });
    });
  });

  it("marks the desk as read again when the user leaves it", async () => {
    fake.client.agents.markRead.mockResolvedValue(null);
    const view = renderWithClient(<AgentPage agent={agent} />);
    await vi.waitFor(() => {
      expect(fake.client.agents.markRead).toHaveBeenCalledTimes(1);
    });

    view.unmount();

    expect(fake.client.agents.markRead).toHaveBeenCalledTimes(2);
  });

  it("does not mark the desk as read while the tab is hidden", async () => {
    fake.client.agents.markRead.mockResolvedValue(null);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const view = renderWithClient(<AgentPage agent={agent} />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    view.unmount();
    visibility.mockRestore();

    expect(fake.client.agents.markRead).not.toHaveBeenCalled();
  });

  it("does not mark an archived agent's desk as read", async () => {
    fake.client.agents.markRead.mockResolvedValue(null);
    const active = { ...agent, id: "6f9619ff-8b86-4011-b42d-00c04fc964aa" };
    const archivedView = renderWithClient(
      <AgentPage agent={{ ...agent, archivedAt: new Date(0) }} />,
    );
    renderWithClient(<AgentPage agent={active} />);

    await vi.waitFor(() => {
      expect(fake.client.agents.markRead).toHaveBeenCalledWith({
        agentId: active.id,
      });
    });
    archivedView.unmount();
    expect(fake.client.agents.markRead).not.toHaveBeenCalledWith({
      agentId: agent.id,
    });
  });

  it("shows the agent's details in the header", () => {
    renderWithClient(<AgentPage agent={agent} />);

    expect(screen.getByRole("heading", { name: "Web Dev" })).toBeVisible();
    expect(
      screen.getByText("Builds the web app · @web-dev · Medium tier"),
    ).toBeVisible();
  });

  it("opens the edit dialog from the agent actions", async () => {
    const user = userEvent.setup();
    renderWithClient(<AgentPage agent={agent} />);

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit agent" }),
    );

    expect(screen.getByRole("dialog")).toBeVisible();
    expect(screen.getByLabelText("Name")).toHaveValue("Web Dev");
  });

  it("shows an archived agent's chat without a composer and revives it", async () => {
    const user = userEvent.setup();
    fake.client.agents.revive.mockResolvedValue(agent);
    renderWithClient(
      <AgentPage agent={{ ...agent, archivedAt: new Date() }} />,
    );

    expect(screen.getByText("Archived")).toBeVisible();
    expect(
      screen.getByText(
        "This agent is archived. Revive it to send it messages.",
      ),
    ).toBeVisible();
    expect(screen.queryByLabelText("Your message")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    expect(screen.queryByRole("menuitem", { name: "Edit agent" })).toBeNull();
    await user.click(
      await screen.findByRole("menuitem", { name: "Revive agent" }),
    );

    expect(fake.client.agents.revive).toHaveBeenCalledWith(
      { agentId: agent.id },
      expect.anything(),
    );
    await user.click(screen.getByRole("button", { name: "Revive agent" }));
    expect(fake.client.agents.revive).toHaveBeenCalledTimes(2);
  });

  it("lists the subagents and shows an open subagent's transcript instead of the chat", async () => {
    fake.client.desks.subagents.mockResolvedValue({
      subagents: [
        {
          conversationId: 2,
          parentConversationId: 1,
          name: "reviewer",
          tier: "small",
          tools: [],
          task: "Review the change",
          status: "working",
          spawnedAt: "2026-10-31T00:00:00.000Z",
        },
      ],
    });
    fake.client.desks.subagentEvents.mockReturnValue(new Promise(() => {}));
    renderWithClient(<AgentPage agent={agent} subagent={2} />);

    expect(
      await screen.findByRole("heading", { name: "reviewer" }),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Subagents: 1, 1 working" }),
    ).toBeVisible();
    const panel = screen.getByRole("complementary", { name: "Subagents 1" });
    expect(
      within(panel).getByRole("link", { name: /^reviewer/ }),
    ).toHaveAttribute("aria-current", "page");
    expect(
      screen.getByLabelText("Your message").closest("[inert]"),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Stop subagent" })).toBeVisible();
  });

  it("focuses the conversation when the transcript closes", async () => {
    fake.client.desks.subagents.mockResolvedValue({ subagents: [] });
    const view = renderWithClient(<AgentPage agent={agent} subagent={9} />);
    await screen.findByText("This subagent no longer exists.");

    view.rerender(
      <QueryClientProvider client={view.queryClient}>
        <ComponentTestingProvider>
          <AgentPage agent={agent} />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );

    const messages = screen.getByRole("region", { name: "Messages" });
    expect(messages).toHaveFocus();
    expect(messages.closest("[inert]")).toBeNull();
  });

  it("says when the subagents cannot be loaded and loads them again", async () => {
    const user = userEvent.setup();
    fake.client.desks.subagents.mockRejectedValueOnce(new Error("offline"));
    renderWithClient(<AgentPage agent={agent} />);

    const panel = await screen.findByRole("complementary", {
      name: "Subagents",
    });
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      "The subagents could not be loaded.",
    );
    fake.client.desks.subagents.mockResolvedValue({ subagents: [] });
    await user.click(within(panel).getByRole("button", { name: "Try again" }));

    await vi.waitFor(() => {
      expect(screen.queryByRole("complementary")).toBeNull();
    });
  });

  it("says when an opened subagent no longer exists", async () => {
    renderWithClient(<AgentPage agent={agent} subagent={9} />);

    expect(
      await screen.findByText("This subagent no longer exists."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Subagents/ })).toBeNull();
  });

  it("explains why a default agent cannot be archived", async () => {
    const user = userEvent.setup();
    fake.client.agents.archive.mockRejectedValue(
      new ORPCError("AGENT_IS_DEFAULT", {
        defined: true,
        data: { scope: "Organization" },
      }),
    );
    renderWithClient(
      <AgentPage
        agent={{ ...agent, slug: "lead", name: "Lead", managesScope: true }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Agent actions" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Archive agent" }),
    );
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive agent" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The agent is the default agent of Organization. Set another default agent in Settings > Scopes first.",
    );
  });
});
