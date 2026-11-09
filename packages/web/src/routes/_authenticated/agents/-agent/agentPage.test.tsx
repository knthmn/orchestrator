import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";

const fake = vi.hoisted(() => ({
  client: {
    agents: {
      create: vi.fn(),
      update: vi.fn(),
      archive: vi.fn(),
      revive: vi.fn(),
      list: vi.fn(() => Promise.resolve({ agents: [] })),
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
      events: vi.fn(),
      send: vi.fn(),
      stop: vi.fn(),
      subagents: vi.fn(() => Promise.resolve({ subagents: [] })),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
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
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{children}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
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

    await user.click(screen.getByRole("button", { name: "Archive agent" }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive agent" }),
    );

    expect(fake.client.agents.archive).toHaveBeenCalledWith(
      { agentId: agent.id },
      expect.anything(),
    );
  });

  it("shows an archived agent's chat without a composer", () => {
    renderWithClient(
      <AgentPage agent={{ ...agent, archivedAt: new Date() }} />,
    );

    expect(
      screen.getByText(
        "This agent is archived. Revive it to send it messages.",
      ),
    ).toBeVisible();
    expect(screen.queryByLabelText("Your message")).toBeNull();
    expect(screen.getByRole("button", { name: "Revive agent" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit agent" })).toBeNull();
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

    await user.click(screen.getByRole("button", { name: "Archive agent" }));
    const dialog = screen.getByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive agent" }),
    );

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The agent is the default agent of Organization. Set another default agent in Settings > Scopes first.",
    );
  });
});
