import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { POOL_IDS } from "@/testModelPools";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    secrets: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: { create: vi.fn(), update: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
}));

const { TriggerForm } = await import("./TriggerForm");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    instructions: "",
    color: "gray",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
  {
    id: WEB_ID,
    parentId: ROOT_ID,
    slug: "web",
    name: "Web",
    instructions: "",
    color: "gray",
    defaultAgentId: null,
    createdAt: new Date(0),
  },
];

function secret(id: string, key: string, scopeId: string): SecretDto {
  return {
    id,
    scopeId,
    key,
    description: "",
    valueSetAt: null,
    agentIds: [],
    grants: [],
    triggerNames: [],
    createdAt: new Date(0),
  };
}

const lead: AgentDto = {
  id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  address: "6f9619",
  name: "Lead",
  role: "",
  icon: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: ROOT_ID,
  managesScope: true,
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

describe("TriggerForm", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.agents.list.mockResolvedValue({ agents: [lead] });
    fake.client.secrets.list.mockResolvedValue({ secrets: [] });
    fake.client.scopes.list.mockResolvedValue({ scopes });
  });

  it("shows what is missing before it creates a trigger", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await screen.findByRole("checkbox", { name: "Lead" });
    await user.clear(screen.getByLabelText("Cron expression"));
    await user.type(screen.getByLabelText("Cron expression"), "every day");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByText("Choose at least one agent.")).toBeVisible();
    expect(
      screen.getByText(
        "Enter 5 fields: minute, hour, day of month, month and day of week.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Cron expression")).toHaveAttribute(
      "aria-describedby",
      expect.stringContaining(" ") as string,
    );
    expect(screen.getByText("Enter the message to send.")).toBeVisible();
    expect(fake.client.triggers.create).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(screen.getByLabelText("Name")).toHaveFocus();
    });
    await user.type(screen.getByLabelText("Name"), "daily");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));
    await waitFor(() => {
      expect(screen.getByRole("checkbox", { name: "Lead" })).toHaveFocus();
    });
  });

  it("creates a cron trigger with a fixed message", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    fake.client.triggers.create.mockResolvedValue({ id: "t1" });
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={onSaved}
      />,
    );
    await user.type(screen.getByLabelText("Name"), "daily-ci");
    await user.click(await screen.findByRole("checkbox", { name: "Lead" }));
    await user.clear(screen.getByLabelText("Time zone"));
    await user.type(screen.getByLabelText("Time zone"), "UTC");
    expect(
      screen.getByText("At 09:00, Monday through Friday (UTC)"),
    ).toBeVisible();
    await user.type(screen.getByLabelText("Message"), "Check CI");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(fake.client.triggers.create).toHaveBeenCalledWith(
      {
        kind: "schedule",
        scopeId: ROOT_ID,
        webhook: null,
        name: "daily-ci",
        schedule: { type: "cron", cron: "0 9 * * 1-5", timeZone: "UTC" },
        targetIds: [lead.id],
        message: "Check CI",
        handler: null,
        allowedHosts: [],
        secretKeys: [],
      },
      expect.anything(),
    );
    expect(onSaved).toHaveBeenCalled();
  });

  it("creates a webhook with a generated signing secret", async () => {
    const user = userEvent.setup();
    fake.client.triggers.create.mockResolvedValue({ id: "t2" });
    renderWithClient(
      <TriggerForm
        triggerKind="webhook"
        handler="function handle() { return { messages: [] }; }"
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(screen.queryByLabelText("Cron expression")).toBeNull();
    await user.type(screen.getByLabelText("Name"), "github");
    await user.click(await screen.findByRole("checkbox", { name: "Lead" }));
    await user.type(screen.getByLabelText("Purpose"), "Pushes");
    await user.clear(screen.getByLabelText("Requests per hour"));
    await user.type(screen.getByLabelText("Requests per hour"), "5000");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));
    expect(
      screen.getByText("Enter a whole number from 1 to 3600."),
    ).toBeVisible();
    await user.clear(screen.getByLabelText("Requests per hour"));
    await user.type(screen.getByLabelText("Requests per hour"), "30");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(fake.client.triggers.create).toHaveBeenCalledWith(
      {
        kind: "webhook",
        scopeId: ROOT_ID,
        name: "github",
        schedule: null,
        webhook: {
          purpose: "Pushes",
          maxBodyBytes: 1024 * 1024,
          maxRequestsPerHour: 30,
          signingSecret: { type: "generate" },
        },
        targetIds: [lead.id],
        message: null,
        handler: "function handle() { return { messages: [] }; }",
        allowedHosts: [],
        secretKeys: [],
      },
      expect.anything(),
    );
  });

  it("offers the agents and nearest secrets of the chosen scope", async () => {
    const user = userEvent.setup();
    const wes: AgentDto = {
      ...lead,
      id: "6f9619ff-8b86-4011-b42d-00c04fc96400",
      address: "wes000",
      name: "Wes",
      scopeId: WEB_ID,
      managesScope: false,
    };
    fake.client.agents.list.mockResolvedValue({ agents: [lead, wes] });
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        secret("00000000-0000-4000-8000-0000000000c1", "github", ROOT_ID),
        secret("00000000-0000-4000-8000-0000000000c2", "github", WEB_ID),
        secret("00000000-0000-4000-8000-0000000000c3", "npm", WEB_ID),
      ],
    });
    fake.client.triggers.create.mockResolvedValue({ id: "t3" });
    renderWithClient(
      <TriggerForm
        triggerKind="webhook"
        handler="function handle() { return { messages: [] }; }"
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await screen.findByRole("checkbox", { name: "Lead" });
    await waitFor(() => {
      expect(screen.getAllByRole("checkbox", { name: "github" })).toHaveLength(
        1,
      );
    });
    expect(screen.queryByRole("checkbox", { name: "npm" })).toBeNull();

    await chooseOption(user, screen.getByLabelText("Scope"), "Web");
    expect(screen.queryByRole("checkbox", { name: "Lead" })).toBeNull();
    expect(screen.getAllByRole("checkbox", { name: "github" })).toHaveLength(1);
    await user.click(screen.getByRole("checkbox", { name: "Wes" }));
    await user.click(screen.getByRole("checkbox", { name: "npm" }));
    await user.type(screen.getByLabelText("Name"), "web-hook");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(fake.client.triggers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        scopeId: WEB_ID,
        targetIds: [wes.id],
        secretKeys: ["npm"],
      }),
      expect.anything(),
    );
  });
});
