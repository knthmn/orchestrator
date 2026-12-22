import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerCreateInput } from "@/definitions/trigger.defn";
import { POOL_IDS } from "@/testModelPools";

mockElementSize();

const fake = vi.hoisted(() => ({
  blocker: vi.fn(() => ({ status: "idle" })),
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
  useBlocker: fake.blocker,
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/scopes">{children}</a>
  ),
}));

const { TriggerForm } = await import("./TriggerForm");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  { id: ROOT_ID, slug: "general", name: "General" },
  { id: WEB_ID, slug: "web", name: "Web" },
].map((scope) => ({
  ...scope,
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
}));

function secret(id: string, key: string, scopeId: string): SecretDto {
  return {
    id,
    key,
    description: "",
    declaredBy: null,
    valueSetAt: null,
    grants: [
      {
        id: `${id}-grant`,
        recipient: { kind: "scope", id: scopeId, name: scopeId },
        agentCount: null,
        grantedBy: null,
        grantedAt: new Date(0),
      },
    ],
    triggerNames: [],
    createdAt: new Date(0),
  };
}

const lead: AgentDto = {
  id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  address: "6f9619",
  name: "Lead",
  createdByAgentId: null,
  tags: [],
  role: "",
  kind: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: ROOT_ID,
  managesScope: true,
  administrator: false,
  administratorGrantedAt: null,
  administratorGrantedBy: null,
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

async function selectAgent(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(await screen.findByLabelText("Agents to wake"));
  await user.click(await screen.findByRole("option", { name }));
  await user.keyboard("{Escape}");
  await waitFor(() => {
    expect(screen.queryByRole("option", { name })).toBeNull();
  });
}

describe("TriggerForm", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.blocker.mockReturnValue({ status: "idle" });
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
    await screen.findByLabelText("Identifier");
    await user.clear(screen.getByLabelText("Cron expression"));
    await user.type(screen.getByLabelText("Cron expression"), "every day");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(screen.getByLabelText("Identifier")).toHaveAttribute(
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
      expect(screen.getByLabelText("Identifier")).toHaveFocus();
    });
    await user.type(await screen.findByLabelText("Identifier"), "daily");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Agents to wake")).toHaveFocus();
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
    await user.type(await screen.findByLabelText("Identifier"), "daily-ci");
    await user.click(screen.getByLabelText("Time zone"));
    await user.type(
      await screen.findByPlaceholderText("Search city or region"),
      "UTC",
    );
    await user.click(await screen.findByRole("option", { name: /^UTC, UTC/ }));
    expect(
      screen.getByText("At 09:00, Monday through Friday (UTC)"),
    ).toBeVisible();
    await selectAgent(user, "Lead @ General");
    await user.type(screen.getByLabelText("Message"), "Check CI");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(fake.client.triggers.create).toHaveBeenCalledWith(
      {
        kind: "schedule",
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
    await screen.findByLabelText("Identifier");
    expect(screen.queryByLabelText("Cron expression")).toBeNull();
    await user.type(await screen.findByLabelText("Identifier"), "github");
    await selectAgent(user, "Lead @ General");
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

  it("offers every secret once and grants the checked ones to the trigger", async () => {
    const user = userEvent.setup();
    const wes: AgentDto = {
      ...lead,
      id: "6f9619ff-8b86-4011-b42d-00c04fc96400",
      address: "wes000",
      name: "Wes",
      scopeId: WEB_ID,
      managesScope: false,
      administrator: false,
      administratorGrantedAt: null,
      administratorGrantedBy: null,
    };
    fake.client.agents.list.mockResolvedValue({ agents: [lead, wes] });
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        secret("00000000-0000-4000-8000-0000000000c1", "github", ROOT_ID),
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
    await screen.findByLabelText("Identifier");
    expect(
      await screen.findByRole("checkbox", { name: "github" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Checking a secret grants it to this trigger only; no agent gets it. Each run checks the grants again.",
      ),
    ).toBeVisible();
    await user.click(screen.getByLabelText("Agents to wake"));
    await user.click(await screen.findByRole("option", { name: "Wes @ Web" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("checkbox", { name: "npm" }));
    await user.type(screen.getByLabelText("Identifier"), "web-hook");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(fake.client.triggers.create).toHaveBeenCalledWith(
      expect.objectContaining({
        targetIds: [wes.id],
        secretKeys: ["npm"],
      }),
      expect.anything(),
    );
    const created = fake.client.triggers.create.mock.calls.at(-1)?.[0] as
      | TriggerCreateInput
      | undefined;
    expect(created).not.toHaveProperty("scopeId");
    expect(created?.webhook?.signingSecret).toEqual({ type: "generate" });
  });
  it("derives the identifier from purpose until it is manually edited", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await user.type(
      await screen.findByLabelText("Name from purpose"),
      "Check CI",
    );
    expect(
      screen.getByLabelText("Name from purpose"),
    ).toHaveAccessibleDescription("Used to fill the identifier; not saved.");
    expect(screen.getByLabelText("Identifier")).toHaveValue("check-ci");
    await user.type(screen.getByLabelText("Name from purpose"), " daily");
    expect(screen.getByLabelText("Identifier")).toHaveValue("check-ci-daily");
    await user.clear(screen.getByLabelText("Identifier"));
    await user.type(screen.getByLabelText("Identifier"), "custom");
    await user.type(screen.getByLabelText("Name from purpose"), " now");
    expect(screen.getByLabelText("Identifier")).toHaveValue("custom");
  });

  it("keeps the signing secret bound and out of the grants when saving another edit", async () => {
    const user = userEvent.setup();
    const leaf = {
      ...scopes[0],
      id: "00000000-0000-4000-8000-000000000003",
      slug: "docs",
      name: "Docs",
    } as ScopeDto;
    fake.client.scopes.list.mockResolvedValue({ scopes: [...scopes, leaf] });
    fake.client.agents.list.mockResolvedValue({
      agents: [{ ...lead, scopeId: leaf.id }],
    });
    fake.client.secrets.list.mockResolvedValue({
      secrets: [
        secret("leaf", "signing", "00000000-0000-4000-8000-000000000003"),
      ],
    });
    const trigger = {
      id: "webhook-id",
      owner: null,
      unusableKeys: [],
      privateSecrets: [],
      name: "publish",
      kind: "webhook" as const,
      schedule: null,
      webhook: {
        url: "https://example.test/hook",
        purpose: "Publish",
        signingSecretKey: "signing",
        signing: "shared" as const,
        signingState: "set" as const,
        signingSecretDeleted: false,
        maxBodyBytes: 1024,
        maxRequestsPerHour: 60,
        requestCount: 0,
        lastRequestAt: null,
      },
      targets: [
        {
          agentId: lead.id,
          address: lead.address,
          name: lead.name,
          archived: false,
        },
      ],
      message: null,
      handler: "return {}",
      allowedHosts: [],
      secretKeys: ["signing"],
      state: null,
      paused: false,
      failing: false,
      done: false,
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunError: null,
      createdBy: { type: "user" as const, userId: "user", name: "User" },
      createdAt: new Date(0),
    };
    fake.client.triggers.update.mockResolvedValue(trigger);
    renderWithClient(
      <TriggerForm
        triggerKind="webhook"
        trigger={trigger}
        handler="return {}"
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await user.type(await screen.findByLabelText("Purpose"), " docs");
    expect(screen.queryByRole("checkbox", { name: "signing" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save trigger" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalled();
    });
    expect(fake.client.triggers.update.mock.calls[0]?.[0]).not.toHaveProperty(
      "secretKeys",
    );
  });

  it("keeps the type of an existing trigger and its secrets when saving", async () => {
    const user = userEvent.setup();
    const trigger = {
      id: "schedule-id",
      owner: null,
      unusableKeys: [],
      privateSecrets: [],
      name: "nightly",
      kind: "schedule" as const,
      schedule: { type: "cron" as const, cron: "0 9 * * *", timeZone: "UTC" },
      webhook: null,
      targets: [
        {
          agentId: lead.id,
          address: lead.address,
          name: lead.name,
          archived: false,
        },
      ],
      message: null,
      handler: "return {}",
      allowedHosts: [],
      secretKeys: ["token"],
      state: null,
      paused: false,
      failing: false,
      done: false,
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunError: null,
      createdBy: { type: "user" as const, userId: "user", name: "User" },
      createdAt: new Date(0),
    };
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        trigger={trigger}
        handler="return {}"
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    fake.client.triggers.update.mockResolvedValue(trigger);
    await user.type(await screen.findByLabelText("Allowed hosts"), "a.test");
    expect(screen.queryByLabelText("What it sends")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save trigger" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalled();
    });
    const saved: unknown = fake.client.triggers.update.mock.calls[0]?.[0];
    expect(saved).toMatchObject({ message: null, handler: "return {}" });
    expect(saved).not.toHaveProperty("secretKeys");
    expect(saved).not.toHaveProperty("privateSecrets");
  });

  it("does not offer an unsaved purpose when editing a schedule", async () => {
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        trigger={{
          id: "schedule-id",
          owner: null,
          unusableKeys: [],
          privateSecrets: [],
          name: "daily-ci",
          kind: "schedule",
          schedule: { type: "cron", cron: "0 9 * * 1-5", timeZone: "UTC" },
          webhook: null,
          targets: [],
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
          createdBy: { type: "user", userId: "user", name: "User" },
          createdAt: new Date(0),
        }}
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(await screen.findByLabelText("Identifier")).toHaveValue("daily-ci");
    expect(screen.queryByLabelText("Purpose")).toBeNull();
    expect(screen.queryByLabelText("Name from purpose")).toBeNull();
  });

  it("offers agents of every scope as targets", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockResolvedValue({
      agents: [
        lead,
        { ...lead, id: "web-agent", name: "Web agent", scopeId: WEB_ID },
      ],
    });
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await screen.findByLabelText("Name from purpose");
    expect(screen.queryByLabelText("Scope")).toBeNull();
    await user.click(screen.getByLabelText("Agents to wake"));
    expect(
      await screen.findByRole("option", { name: "Lead @ General" }),
    ).toBeVisible();
    expect(
      screen.getByRole("option", { name: "Web agent @ Web" }),
    ).toBeVisible();
  });

  it("explains that only the owner agent changes its trigger", async () => {
    const user = userEvent.setup();
    fake.client.triggers.create.mockRejectedValue(
      new ORPCError("OWNED_BY_AGENT", { defined: true, status: 403 }),
    );
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await user.type(await screen.findByLabelText("Identifier"), "daily");
    await selectAgent(user, "Lead @ General");
    await user.type(screen.getByLabelText("Message"), "Check CI");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));
    expect(
      await screen.findByText(
        "This trigger belongs to an agent, so only that agent can change it.",
      ),
    ).toBeVisible();
  });

  it("applies schedule presets while keeping cron editable", async () => {
    const user = userEvent.setup();
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    await chooseOption(
      user,
      await screen.findByLabelText("Repeat"),
      "Every hour",
    );
    expect(screen.getByLabelText("Cron expression")).toHaveValue("0 * * * *");
    expect(screen.getByText("Next runs")).toBeVisible();
    await user.clear(screen.getByLabelText("Cron expression"));
    await user.type(screen.getByLabelText("Cron expression"), "15 10 * * *");
    expect(screen.getByLabelText("Repeat")).toHaveTextContent("Custom");
  });

  it.each([
    "Purpose",
    "Largest body in KB",
    "Requests per hour",
    "Signing secret",
  ])("guards unsaved changes to %s", async (label) => {
    const user = userEvent.setup();
    renderWithClient(
      <TriggerForm
        triggerKind="webhook"
        handler="function handle() {}"
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    const field = await screen.findByLabelText(label);
    expect(fake.blocker).toHaveBeenLastCalledWith(
      expect.objectContaining({ enableBeforeUnload: false }),
    );
    if (label === "Signing secret") {
      await chooseOption(user, field, "No signing secret");
    } else {
      await user.type(field, "2");
    }
    expect(fake.blocker).toHaveBeenLastCalledWith(
      expect.objectContaining({ enableBeforeUnload: true }),
    );
  });

  it("shows loading and retries failed form queries", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockRejectedValueOnce(new Error("offline"));
    renderWithClient(
      <TriggerForm
        triggerKind="schedule"
        handler=""
        onHandlerChange={() => {}}
        onSaved={() => {}}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading trigger form",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The trigger form could not be loaded.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Name from purpose")).toBeVisible();
  });
});
