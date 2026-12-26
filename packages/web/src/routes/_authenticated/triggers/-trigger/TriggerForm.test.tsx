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
import type { TriggerDto, TriggerKind } from "@/definitions/trigger.defn";
import { POOL_IDS } from "@/testModelPools";

mockElementSize();

const fake = vi.hoisted(() => ({
  blocker: vi.fn(() => ({ status: "idle" })),
  client: {
    agents: { list: vi.fn() },
    secrets: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: {
      get: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      history: vi.fn(),
      test: vi.fn(),
    },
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
const { readIssuedKey } = await import("./issuedKeys");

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
        isWebhook: false,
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

const HANDLER = "function handle() { return { messages: [] }; }";

const TRIGGER_ID = "00000000-0000-4000-8000-000000000010";

function triggerDto(overrides: Partial<TriggerDto>): TriggerDto {
  return {
    id: TRIGGER_ID,
    owner: null,
    unusableKeys: [],
    privateSecrets: [],
    name: "nightly",
    kind: "schedule",
    schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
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
    handler: HANDLER,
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
    ...overrides,
  };
}

function webhookDto(
  overrides: Partial<NonNullable<TriggerDto["webhook"]>>,
  trigger: Partial<TriggerDto> = {},
): TriggerDto {
  return triggerDto({
    kind: "webhook",
    name: "publish",
    schedule: null,
    webhook: {
      url: "https://example.test/hook",
      purpose: "Publish",
      signingSecretKey: null,
      signing: "private",
      signingState: "set",
      signingSecretDeleted: false,
      signingKeyGranted: false,
      maxBodyBytes: 1024,
      maxRequestsPerHour: 60,
      requestCount: 0,
      lastRequestAt: null,
      lastRequestStatus: null,
      ...overrides,
    },
    ...trigger,
  });
}

function renderForm(
  props: {
    kind?: TriggerKind;
    trigger?: TriggerDto;
    addKey?: boolean;
    onSaved?: () => void;
  } = {},
) {
  return renderWithClient(
    <TriggerForm
      kind="schedule"
      onSaved={() => {}}
      onCancel={() => {}}
      {...props}
    />,
  );
}

const input = (mock: { mock: { calls: unknown[][] } }): unknown =>
  mock.mock.calls.at(-1)?.[0];

describe("TriggerForm", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.blocker.mockReturnValue({ status: "idle" });
    fake.client.agents.list.mockResolvedValue({ agents: [lead] });
    fake.client.secrets.list.mockResolvedValue({
      secrets: [secret("c1", "github", ROOT_ID), secret("c2", "npm", WEB_ID)],
    });
    fake.client.scopes.list.mockResolvedValue({ scopes });
    fake.client.triggers.create.mockResolvedValue({ id: "created" });
    fake.client.triggers.update.mockResolvedValue({ id: "updated" });
  });

  it("shows what is missing and focuses the first problem", async () => {
    const user = userEvent.setup();
    renderForm();
    const name = await screen.findByLabelText("Name");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Choose at least one agent.")).toBeVisible();
    expect(screen.getByText("Enter the message to send.")).toBeVisible();
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    await user.type(name, "daily");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));
    await waitFor(() => {
      expect(screen.getByLabelText("Agents to wake")).toHaveFocus();
    });
    expect(fake.client.triggers.create).not.toHaveBeenCalled();
  });

  it("saves a name typed in plain words as a slug", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderForm({ onSaved });
    await user.type(await screen.findByLabelText("Name"), "Daily CI check");
    expect(screen.getByLabelText("Name")).toHaveAccessibleDescription(
      "Agents see daily-ci-check",
    );
    await selectAgent(user, "Lead @ General");
    await chooseOption(user, screen.getByLabelText("How often"), "Every hour");
    await user.type(screen.getByLabelText("Message"), "Check CI");
    await user.click(screen.getByRole("button", { name: "Create trigger" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(input(fake.client.triggers.create)).toMatchObject({
      kind: "schedule",
      webhook: null,
      name: "daily-ci-check",
      schedule: { type: "cron", cron: "0 * * * *" },
      targetIds: [lead.id],
      message: "Check CI",
      handler: null,
      allowedHosts: [],
      secretKeys: [],
    });
    expect(input(fake.client.triggers.create)).not.toHaveProperty("paused");
  });

  it("creates a paused handler trigger with a private and a shared secret", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(await screen.findByLabelText("Name"), "poll");
    await selectAgent(user, "Lead @ General");
    expect(screen.queryByRole("button", { name: "Create paused" })).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Handler" }));
    await user.click(screen.getByRole("button", { name: "Add secret" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "New private secret" }),
    );
    await user.click(screen.getByRole("button", { name: "Create paused" }));
    expect(
      screen.getByText(/^Enter a name of letters, digits, dots/),
    ).toBeVisible();
    await user.type(screen.getByLabelText("Secret name"), "API_TOKEN");
    await user.click(screen.getByRole("button", { name: "Create paused" }));
    expect(
      screen.getByText("Enter a value of 4 to 8,192 characters."),
    ).toBeVisible();
    await user.type(screen.getByLabelText("Value"), "private-value");
    await user.click(screen.getByRole("button", { name: "Add secret" }));
    await user.click(
      await screen.findByRole("menuitem", { name: "Use a shared secret" }),
    );
    await chooseOption(user, screen.getByLabelText("Shared secret"), "npm");
    await user.click(screen.getByRole("button", { name: "Create paused" }));

    await waitFor(() => {
      expect(fake.client.triggers.create).toHaveBeenCalled();
    });
    expect(input(fake.client.triggers.create)).toMatchObject({
      paused: true,
      message: null,
      secretKeys: ["npm"],
      privateSecrets: {
        set: [{ name: "API_TOKEN", value: "private-value" }],
        remove: [],
      },
    });
  });

  it("generates a signing key for a new webhook and keeps it for the next page", async () => {
    const user = userEvent.setup();
    renderForm({ kind: "webhook" });
    await user.type(await screen.findByLabelText("Name"), "github");
    expect(screen.queryByLabelText("How often")).toBeNull();
    expect(screen.getByLabelText(/^Generate a key/)).toBeChecked();
    expect(
      screen.getByText(
        "The handler code must check the signature. The server does not enforce it.",
      ),
    ).toBeVisible();
    await selectAgent(user, "Lead @ General");
    await user.click(screen.getByRole("button", { name: "Change limits" }));
    const rate = screen.getByLabelText("requests per hour");
    await user.clear(rate);
    await user.type(rate, "5000");
    await user.click(screen.getByRole("button", { name: "Create webhook" }));
    expect(
      screen.getByText("Enter a whole number from 1 to 3600."),
    ).toBeVisible();
    await user.clear(rate);
    await user.type(rate, "30");
    await user.click(screen.getByRole("button", { name: "Create webhook" }));

    await waitFor(() => {
      expect(readIssuedKey("created")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });
    expect(input(fake.client.triggers.create)).toMatchObject({
      kind: "webhook",
      schedule: null,
      webhook: {
        maxBodyBytes: 1024 * 1024,
        maxRequestsPerHour: 30,
        signingSecret: { type: "private", value: readIssuedKey("created") },
      },
    });
  });

  it("warns about a webhook without a signing key and changes the starter code", async () => {
    const user = userEvent.setup();
    renderForm({ kind: "webhook" });
    await user.click(await screen.findByLabelText("No signing key"));
    expect(
      screen.getByText(
        "Anyone with the address can run this handler with its secrets.",
      ),
    ).toBeVisible();
    const code = screen.getByLabelText<HTMLTextAreaElement>("Handler code");
    expect(code.value).not.toContain("signingSecret");
  });

  it("requires a value for the service's own key", async () => {
    const user = userEvent.setup();
    renderForm({ kind: "webhook" });
    await user.type(await screen.findByLabelText("Name"), "github");
    await selectAgent(user, "Lead @ General");
    await user.click(screen.getByLabelText(/^Enter the service's own key/));
    await user.click(screen.getByRole("button", { name: "Create webhook" }));
    expect(
      screen.getByText("Enter a key of 4 to 8,192 characters."),
    ).toBeVisible();
    await waitFor(() => {
      expect(screen.getByLabelText("Key")).toHaveFocus();
    });
    await user.type(screen.getByLabelText("Key"), "service-key");
    await user.click(screen.getByRole("button", { name: "Create webhook" }));
    await waitFor(() => {
      expect(fake.client.triggers.create).toHaveBeenCalled();
    });
    expect(input(fake.client.triggers.create)).toMatchObject({
      webhook: { signingSecret: { type: "private", value: "service-key" } },
    });
  });

  it("keeps the signing key and secrets when saving another change", async () => {
    const user = userEvent.setup();
    renderForm({
      kind: "webhook",
      trigger: webhookDto(
        { signing: "shared", signingSecretKey: "github" },
        { secretKeys: ["github", "npm"] },
      ),
    });
    await user.type(await screen.findByLabelText("Purpose"), " docs");
    expect(screen.queryByRole("button", { name: "Remove github" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalled();
    });
    const saved = input(fake.client.triggers.update) as Record<string, unknown>;
    expect(saved).not.toHaveProperty("secretKeys");
    expect(saved).not.toHaveProperty("privateSecrets");
    expect(saved["webhook"]).not.toHaveProperty("signingSecret");
    expect(saved["webhook"]).toMatchObject({ purpose: "Publish docs" });
  });

  it("shows a signing key that the handler also has as a secret", async () => {
    const user = userEvent.setup();
    const trigger = webhookDto(
      {
        signing: "shared",
        signingSecretKey: "github",
        signingKeyGranted: true,
      },
      { secretKeys: ["github", "npm"] },
    );
    fake.client.triggers.get.mockResolvedValue(trigger);
    renderForm({ kind: "webhook", trigger });
    await user.type(await screen.findByLabelText("Purpose"), " docs");
    expect(screen.getByText(/github is also the signing key/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalledTimes(1);
    });
    expect(input(fake.client.triggers.update)).not.toHaveProperty("secretKeys");

    await user.click(screen.getByRole("button", { name: "Remove npm" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText(/^This is the signing key/)).toBeVisible();
    expect(fake.client.triggers.update).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Remove github" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalledTimes(2);
    });
    expect(fake.client.triggers.update.mock.calls[1]?.[0]).toMatchObject({
      secretKeys: [],
    });
  });

  it("shows the overlap while the shared signing key has no value", async () => {
    renderForm({
      kind: "webhook",
      trigger: webhookDto(
        {
          signing: "shared",
          signingState: "missing",
          signingSecretKey: "github",
          signingKeyGranted: true,
        },
        { secretKeys: ["github"] },
      ),
    });
    expect(
      await screen.findByText(/github is also the signing key/),
    ).toBeVisible();
  });

  it("keeps a secret that only has the name of a deleted signing key", async () => {
    const user = userEvent.setup();
    const trigger = webhookDto(
      {
        signing: "shared",
        signingState: "missing",
        signingSecretKey: "github",
        signingSecretDeleted: true,
      },
      { secretKeys: ["github", "npm"] },
    );
    fake.client.triggers.get.mockResolvedValue(trigger);
    renderForm({ kind: "webhook", trigger });
    await user.click(await screen.findByRole("button", { name: "Remove npm" }));
    expect(screen.queryByText(/is also the signing key/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalled();
    });
    expect(input(fake.client.triggers.update)).toMatchObject({
      secretKeys: ["github"],
    });
  });

  it("says who else a shared signing key affects", async () => {
    const user = userEvent.setup();
    const grant = (kind: "agent" | "trigger", id: string) => ({
      id: `grant-${id}`,
      recipient: { kind, id, name: id },
      isWebhook: kind === "trigger",
      agentCount: null,
      grantedBy: null,
      grantedAt: new Date(0),
    });
    const secret = {
      id: "00000000-0000-4000-8000-000000000030",
      key: "HOOK_KEY",
      description: "",
      declaredBy: { kind: "agent", id: lead.id, name: "Dev" },
      valueSetAt: new Date(0),
      grants: [grant("agent", lead.id), grant("trigger", TRIGGER_ID)],
      triggerNames: ["publish", "releases"],
      createdAt: new Date(0),
    };
    fake.client.secrets.list.mockResolvedValue({ secrets: [secret] });
    renderForm({
      kind: "webhook",
      trigger: webhookDto({ signingState: "missing" }),
    });
    await user.click(await screen.findByLabelText("Use a shared secret"));
    await user.click(screen.getByRole("combobox", { name: "Shared secret" }));
    await user.click(await screen.findByRole("option", { name: "HOOK_KEY" }));
    expect(screen.getByText(/Dev declared this secret/)).toHaveTextContent(
      "Access through a scope stays. Also used by releases. Those that belong to Dev may stop receiving it.",
    );
    expect(screen.queryByText(/can sign requests as the service/)).toBeNull();
  });

  it.each([
    ["a scope", "scope", "00000000-0000-4000-8000-000000000041"],
    ["another agent", "agent", "00000000-0000-4000-8000-000000000042"],
    ["another webhook", "trigger", "00000000-0000-4000-8000-000000000043"],
  ] as const)(
    "warns that %s with the shared signing key can sign requests",
    async (_, kind, id) => {
      const user = userEvent.setup();
      const grant = (recipient: { kind: string; id: string }) => ({
        id: `grant-${recipient.id}`,
        recipient: { ...recipient, name: "Other" },
        isWebhook: recipient.kind === "trigger",
        agentCount: null,
        grantedBy: null,
        grantedAt: new Date(0),
      });
      fake.client.secrets.list.mockResolvedValue({
        secrets: [
          {
            id: "00000000-0000-4000-8000-000000000030",
            key: "HOOK_KEY",
            description: "",
            declaredBy: { kind: "agent", id: lead.id, name: "Dev" },
            valueSetAt: new Date(0),
            grants: [
              grant({ kind: "agent", id: lead.id }),
              grant({ kind: "trigger", id: TRIGGER_ID }),
              grant({ kind, id }),
            ],
            triggerNames: ["publish"],
            createdAt: new Date(0),
          },
        ],
      });
      renderForm({
        kind: "webhook",
        trigger: webhookDto({ signingState: "missing" }),
      });
      await user.click(await screen.findByLabelText("Use a shared secret"));
      await user.click(screen.getByRole("combobox", { name: "Shared secret" }));
      await user.click(await screen.findByRole("option", { name: "HOOK_KEY" }));
      expect(
        screen.getByText(/can sign requests as the service/),
      ).toBeInTheDocument();
    },
  );

  it("opens the key field when a missing key is added", async () => {
    const user = userEvent.setup();
    renderForm({
      kind: "webhook",
      addKey: true,
      trigger: webhookDto({ signingState: "missing" }),
    });
    await user.type(await screen.findByLabelText("Key"), "late-key");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalled();
    });
    expect(input(fake.client.triggers.update)).toMatchObject({
      webhook: { signingSecret: { type: "private", value: "late-key" } },
    });
  });

  it("replaces and removes private secrets of an existing trigger", async () => {
    const user = userEvent.setup();
    const setAt = new Date(0);
    renderForm({
      trigger: triggerDto({
        privateSecrets: [
          { purpose: "handler", name: "A_KEY", setAt },
          { purpose: "handler", name: "B_KEY", setAt },
        ],
      }),
    });
    await user.click(
      await screen.findByRole("button", { name: "Replace A_KEY" }),
    );
    await user.type(screen.getByLabelText("New value of A_KEY"), "next-value");
    await user.click(screen.getByRole("button", { name: "Remove B_KEY" }));
    expect(screen.getByText("Deleted when you save")).toBeVisible();
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Undo removing B_KEY" }),
      ).toHaveFocus();
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalled();
    });
    expect(input(fake.client.triggers.update)).toMatchObject({
      privateSecrets: {
        set: [{ name: "A_KEY", value: "next-value" }],
        remove: ["B_KEY"],
      },
    });
  });

  it("retries a failed paused creation as paused", async () => {
    const user = userEvent.setup();
    fake.client.triggers.create.mockRejectedValueOnce(new Error("offline"));
    renderForm();
    await user.type(await screen.findByLabelText("Name"), "poll");
    await selectAgent(user, "Lead @ General");
    await user.click(screen.getByRole("radio", { name: "Handler" }));
    await user.click(screen.getByRole("button", { name: "Create paused" }));
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(fake.client.triggers.create).toHaveBeenCalledTimes(2);
    });
    expect(input(fake.client.triggers.create)).toMatchObject({ paused: true });
  });

  it("does not pause a fixed message when a paused creation is retried", async () => {
    const user = userEvent.setup();
    fake.client.triggers.create.mockRejectedValueOnce(new Error("offline"));
    renderForm();
    await user.type(await screen.findByLabelText("Name"), "poll");
    await selectAgent(user, "Lead @ General");
    await user.click(screen.getByRole("radio", { name: "Handler" }));
    await user.click(screen.getByRole("button", { name: "Create paused" }));
    const retry = await screen.findByRole("button", { name: "Retry" });
    await user.click(screen.getByRole("radio", { name: "Fixed message" }));
    await user.type(screen.getByLabelText("Message"), "hi");
    await user.click(retry);
    await waitFor(() => {
      expect(fake.client.triggers.create).toHaveBeenCalledTimes(2);
    });
    expect(input(fake.client.triggers.create)).not.toHaveProperty("paused");
  });

  it("keeps names of up to 40 characters", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.type(
      await screen.findByLabelText("Name"),
      "Summarise every open pull request daily",
    );
    expect(
      screen.getByText("summarise-every-open-pull-request-daily"),
    ).toBeVisible();
  });

  it("keeps shared secrets granted or revoked elsewhere while the form is open", async () => {
    const user = userEvent.setup();
    fake.client.triggers.get.mockResolvedValue(
      triggerDto({ secretKeys: ["github", "npm"] }),
    );
    renderForm({ trigger: triggerDto({ secretKeys: ["github", "old"] }) });
    await screen.findByLabelText("Name");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalledTimes(1);
    });
    expect(input(fake.client.triggers.update)).not.toHaveProperty("secretKeys");
    await user.click(screen.getByRole("button", { name: "Remove github" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.triggers.update).toHaveBeenCalledTimes(2);
    });
    expect(input(fake.client.triggers.update)).toMatchObject({
      secretKeys: ["npm"],
    });
  });

  it("moves focus to the secrets when the server refuses them", async () => {
    const user = userEvent.setup();
    fake.client.triggers.update.mockRejectedValue(
      new ORPCError("SECRET_NAME_CONFLICT", {
        defined: true,
        status: 409,
        data: { key: "A_KEY", trigger: "nightly" },
      }),
    );
    renderForm({ trigger: triggerDto({}) });
    await user.click(await screen.findByRole("button", { name: "Save" }));
    const add = screen.getByRole("button", { name: "Add secret" });
    await waitFor(() => {
      expect(add).toHaveFocus();
    });
    expect(add).toHaveAccessibleDescription(
      "Two secrets are named A_KEY. Remove one.",
    );
  });

  it("says what a test ignores and why it was refused", async () => {
    const user = userEvent.setup();
    fake.client.triggers.history.mockResolvedValue({ entries: [], total: 0 });
    fake.client.triggers.test.mockRejectedValue(
      new ORPCError("AGENT_ARCHIVED", { defined: true, status: 409 }),
    );
    renderForm({ kind: "webhook", trigger: webhookDto({}) });
    await user.click(await screen.findByRole("button", { name: "Test" }));
    expect(screen.queryByText(/saved signing key choice/)).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Change signing key" }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText(/^Generate a key/)).toHaveFocus();
    });
    expect(screen.getByText(/saved signing key choice/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Run test" }));
    expect(
      await screen.findByText(/^An archived agent cannot be woken/),
    ).toBeVisible();
  });

  it("does not offer another type for an existing trigger", async () => {
    renderForm({ trigger: triggerDto({}) });
    expect(await screen.findByLabelText("Handler code")).toHaveValue(HANDLER);
    expect(screen.queryByLabelText("What it sends")).toBeNull();
  });

  it("offers agents of every scope", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockResolvedValue({
      agents: [
        lead,
        { ...lead, id: "web-agent", name: "Web agent", scopeId: WEB_ID },
      ],
    });
    renderForm();
    await user.click(await screen.findByLabelText("Agents to wake"));
    expect(
      await screen.findByRole("option", { name: "Lead @ General" }),
    ).toBeVisible();
    expect(
      screen.getByRole("option", { name: "Web agent @ Web" }),
    ).toBeVisible();
  });

  it("explains that only the owner agent changes its trigger", async () => {
    const user = userEvent.setup();
    fake.client.triggers.update.mockRejectedValue(
      new ORPCError("OWNED_BY_AGENT", { defined: true, status: 403 }),
    );
    renderForm({ trigger: triggerDto({}) });
    await user.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText(/belongs to an agent/)).toBeVisible();
  });

  it.each(["Name", "Purpose", "No signing key"])(
    "guards unsaved changes to %s",
    async (label) => {
      const user = userEvent.setup();
      renderForm({ kind: "webhook" });
      const field = await screen.findByLabelText(label);
      expect(fake.blocker).toHaveBeenLastCalledWith(
        expect.objectContaining({ enableBeforeUnload: false }),
      );
      await (label === "No signing key"
        ? user.click(field)
        : user.type(field, "2"));
      expect(fake.blocker).toHaveBeenLastCalledWith(
        expect.objectContaining({ enableBeforeUnload: true }),
      );
    },
  );

  it("shows loading and retries a failed query", async () => {
    const user = userEvent.setup();
    fake.client.agents.list.mockRejectedValueOnce(new Error("offline"));
    renderForm();
    expect(screen.getByRole("status")).toHaveTextContent("Loading form");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The form could not be loaded.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByLabelText("Name")).toBeVisible();
  });
});
