import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { TriggerDto } from "@/definitions/trigger.defn";
import type {
  WebhookProposalConfig,
  WebhookProposalDto,
} from "@/definitions/webhookProposal.defn";

mockElementSize();

const fake = vi.hoisted(() => ({
  navigate: vi.fn(),
  client: {
    agents: { list: vi.fn() },
    secrets: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: {
      get: vi.fn(),
      history: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      delete: vi.fn(),
      clearState: vi.fn(),
      test: vi.fn(),
    },
    webhookProposals: {
      list: vi.fn(),
      activate: vi.fn(),
      approve: vi.fn(),
      reject: vi.fn(),
      takeOver: vi.fn(),
      test: vi.fn(),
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
    params,
  }: Omit<ComponentProps<"a">, "href"> & {
    children: ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => (
    <a href={to.replace(/\$(\w+)/, (_, key: string) => params?.[key] ?? "")}>
      {children}
    </a>
  ),
}));

const { ProposalForm } = await import("./ProposalForm");
const { TriggerDetails } = await import("./TriggerDetails");
const { TriggerForm } = await import("./TriggerForm");
const { forgetIssuedKey, readIssuedKey } = await import("./issuedKeys");
const { WebhookProposals } =
  await import("../../settings/-integrations/WebhookProposals");

const onActivated = vi.fn();
const AGENT = "00000000-0000-4000-8000-000000000002";
const WEBHOOK = "00000000-0000-4000-8000-000000000010";

const config: WebhookProposalConfig = {
  name: "deploys",
  purpose: "Deployments",
  targetIds: [AGENT],
  handler: "function handle() {\n  return { messages: [] };\n}",
  allowedHosts: [],
  maxBodyBytes: 1024,
  maxRequestsPerHour: 60,
  secrets: [],
  signingKey: true,
};

const proposal = (
  changes: Partial<WebhookProposalConfig>,
  overrides: Partial<WebhookProposalDto> = {},
): WebhookProposalDto => ({
  id: "00000000-0000-4000-8000-000000000020",
  webhookId: null,
  kind: "new",
  status: "pending",
  revision: 3,
  agentId: AGENT,
  config: { ...config, ...changes },
  outdated: false,
  proposedAt: new Date(),
  decidedBy: null,
  decidedAt: null,
  note: null,
  ...overrides,
});

const change = (
  changes: Partial<WebhookProposalConfig>,
  overrides: Partial<WebhookProposalDto> = {},
) => proposal(changes, { kind: "change", webhookId: WEBHOOK, ...overrides });

const webhook = (overrides: Partial<TriggerDto> = {}): TriggerDto => ({
  id: WEBHOOK,
  owner: null,
  unusableKeys: [],
  privateSecrets: [],
  name: config.name,
  kind: "webhook",
  schedule: null,
  webhook: {
    url: "https://example.test/hook",
    purpose: config.purpose,
    signingSecretKey: null,
    signing: "private",
    signingState: "set",
    signingSecretDeleted: false,
    signingKeyGranted: false,
    maxBodyBytes: 1024,
    maxRequestsPerHour: 60,
    requestCount: 0,
    lastRequestAt: null,
  },
  targets: [
    { agentId: AGENT, address: "0b0b0b", name: "Dev", archived: false },
  ],
  message: null,
  handler: config.handler,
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
  createdBy: { type: "agent", agentId: AGENT },
  createdAt: new Date(0),
  ...overrides,
});

function show(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const wrap = (content: ReactNode) => (
    <QueryClientProvider client={client}>
      <ComponentTestingProvider>{content}</ComponentTestingProvider>
    </QueryClientProvider>
  );
  const view = render(wrap(children));
  return {
    update: (content: ReactNode) => {
      view.rerender(wrap(content));
    },
  };
}

const sent = (method: ReturnType<typeof vi.fn>) =>
  method.mock.calls[0]?.[0] as Record<string, unknown>;

beforeEach(() => {
  vi.resetAllMocks();
  forgetIssuedKey(WEBHOOK);
  fake.client.agents.list.mockResolvedValue({ agents: [] });
  fake.client.scopes.list.mockResolvedValue({ scopes: [] });
  fake.client.secrets.list.mockResolvedValue({
    secrets: [{ id: "s", key: "STATUS_TOKEN" }],
  });
  fake.client.triggers.history.mockResolvedValue({ entries: [], total: 0 });
  fake.client.webhookProposals.activate.mockResolvedValue(webhook());
  fake.client.webhookProposals.approve.mockResolvedValue(webhook());
  fake.client.webhookProposals.takeOver.mockResolvedValue(webhook());
  fake.client.webhookProposals.reject.mockResolvedValue(undefined);
});

describe("New webhook proposal", () => {
  const withSecret = proposal({
    secrets: [
      { name: "STATUS_TOKEN", description: "Posts to the status page" },
    ],
  });

  it("requires a value for each secret, then activates the reviewed revision", async () => {
    const user = userEvent.setup();
    show(<ProposalForm onActivated={onActivated} proposal={withSecret} />);
    const value = await screen.findByLabelText("Value of STATUS_TOKEN");
    expect(screen.getByText("Posts to the status page")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Create paused" }));
    expect(value).toHaveAccessibleDescription(
      "Enter a value of 4 to 8,192 characters.",
    );
    await waitFor(() => {
      expect(value).toHaveFocus();
    });
    expect(fake.client.webhookProposals.activate).not.toHaveBeenCalled();

    await user.type(value, "secret-value");
    await user.click(screen.getByRole("button", { name: "Create paused" }));
    await waitFor(() => {
      expect(readIssuedKey(WEBHOOK)).toBeDefined();
    });
    expect(sent(fake.client.webhookProposals.activate)).toMatchObject({
      proposalId: withSecret.id,
      revision: 3,
      paused: true,
      name: "deploys",
      secretKeys: [],
      privateSecrets: {
        set: [{ name: "STATUS_TOKEN", value: "secret-value" }],
        remove: [],
      },
      webhook: {
        signingSecret: { type: "private", value: readIssuedKey(WEBHOOK) },
      },
    });
    expect(fake.client.triggers.create).not.toHaveBeenCalled();
  });

  it("uses the shared secret of the same name instead", async () => {
    const user = userEvent.setup();
    show(<ProposalForm onActivated={onActivated} proposal={withSecret} />);
    await user.click(
      await screen.findByRole("button", {
        name: "Use the shared secret instead",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Activate" }));
    await waitFor(() => {
      expect(fake.client.webhookProposals.activate).toHaveBeenCalled();
    });
    const input = sent(fake.client.webhookProposals.activate);
    expect(input).toMatchObject({ secretKeys: ["STATUS_TOKEN"] });
    expect(input).not.toHaveProperty("privateSecrets");
    expect(input).not.toHaveProperty("paused");
  });

  it("tests the code in the form without sending secrets", async () => {
    const user = userEvent.setup();
    fake.client.webhookProposals.test.mockResolvedValue({
      messages: [],
      newState: null,
      error: null,
      log: [],
      response: null,
    });
    show(<ProposalForm onActivated={onActivated} proposal={withSecret} />);
    await user.type(
      await screen.findByLabelText("Value of STATUS_TOKEN"),
      "secret-value",
    );
    await user.click(screen.getByRole("button", { name: "Test" }));
    await user.click(screen.getByRole("button", { name: "Run test" }));
    await waitFor(() => {
      expect(fake.client.webhookProposals.test).toHaveBeenCalled();
    });
    expect(sent(fake.client.webhookProposals.test)).toEqual({
      name: "deploys",
      handler: config.handler,
      targetIds: [AGENT],
      allowedHosts: [],
    });
  });

  it("shows a replaced proposal as a new version", async () => {
    const view = show(
      <ProposalForm onActivated={onActivated} proposal={proposal({})} />,
    );
    expect(await screen.findByLabelText("Name")).toHaveValue("deploys");
    expect(screen.queryByText(/replaced this proposal/)).toBeNull();
    view.update(
      <ProposalForm
        onActivated={onActivated}
        proposal={proposal({ name: "releases" }, { revision: 4 })}
      />,
    );
    expect(await screen.findByLabelText("Name")).toHaveValue("releases");
    expect(screen.getByText(/replaced this proposal/)).toBeVisible();
  });

  it("rejects with a note", async () => {
    const user = userEvent.setup();
    show(<ProposalForm onActivated={onActivated} proposal={proposal({})} />);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    await user.type(
      await screen.findByLabelText("Note (optional)"),
      "Use the old one",
    );
    await user.click(screen.getByRole("button", { name: "Reject proposal" }));
    await waitFor(() => {
      expect(fake.navigate).toHaveBeenCalledWith({
        to: "/settings/integrations",
      });
    });
    expect(sent(fake.client.webhookProposals.reject)).toMatchObject({
      revision: 3,
      note: "Use the old one",
    });
  });
});

describe("Proposed change", () => {
  const review = () => screen.getByRole("region", { name: /Proposed change/ });

  it("shows the changes, names what the new code receives and asks for new secrets", async () => {
    const user = userEvent.setup();
    show(
      <TriggerDetails
        trigger={webhook({
          privateSecrets: [
            { purpose: "handler", name: "OLD_TOKEN", setAt: new Date(0) },
          ],
        })}
        change={change({
          purpose: "Deployments and failures",
          handler: "function handle() {\n  return { messages: [1] };\n}",
          allowedHosts: ["status.example.com"],
          secrets: [
            { name: "OLD_TOKEN", description: "" },
            { name: "NEW_TOKEN", description: "" },
          ],
        })}
      />,
    );
    const section = within(review());
    expect(section.getByText("Deployments")).toBeVisible();
    expect(section.getByText("Deployments and failures")).toBeVisible();
    expect(section.getByText("return { messages: [] };")).toBeVisible();
    expect(
      section.getByText(/The new version also receives/),
    ).toHaveTextContent(
      "The new version also receives the current signing key, OLD_TOKEN and can send it to status.example.com.",
    );
    expect(section.queryByRole("radiogroup")).toBeNull();
    expect(section.queryByLabelText("Value of OLD_TOKEN")).toBeNull();

    await user.click(section.getByRole("button", { name: "Approve" }));
    const value = section.getByLabelText("Value of NEW_TOKEN");
    expect(value).toHaveAccessibleDescription(
      "Enter a value of 4 to 8,192 characters.",
    );
    expect(fake.client.webhookProposals.approve).not.toHaveBeenCalled();
    await user.type(value, "new-value");
    await user.click(section.getByRole("button", { name: "Approve" }));
    await waitFor(() => {
      expect(fake.client.webhookProposals.approve).toHaveBeenCalled();
    });
    expect(sent(fake.client.webhookProposals.approve)).toEqual({
      proposalId: change({}).id,
      revision: 3,
      secretKeys: [],
      privateSecrets: [{ name: "NEW_TOKEN", value: "new-value" }],
    });
  });

  it("asks for a key when the change adds signing and hands it over once", async () => {
    const user = userEvent.setup();
    const onApproved = vi.fn();
    const base = webhook();
    show(
      <TriggerDetails
        trigger={webhook({
          webhook: {
            ...(base.webhook as NonNullable<TriggerDto["webhook"]>),
            signing: "none",
            signingState: "unsigned",
          },
        })}
        change={change({})}
        onApproved={onApproved}
      />,
    );
    const section = within(review());
    expect(section.queryByLabelText("No signing key")).toBeNull();
    await user.click(section.getByRole("button", { name: "Approve" }));
    await waitFor(() => {
      expect(onApproved).toHaveBeenCalled();
    });
    expect(sent(fake.client.webhookProposals.approve)).toMatchObject({
      signingSecret: { type: "private", value: readIssuedKey(WEBHOOK) },
    });
  });

  it("does not say that the new code receives a missing signing key", () => {
    const base = webhook();
    show(
      <TriggerDetails
        trigger={webhook({
          webhook: {
            ...(base.webhook as NonNullable<TriggerDto["webhook"]>),
            signingState: "missing",
          },
        })}
        change={change({ allowedHosts: ["status.example.com"] })}
      />,
    );
    expect(within(review()).queryByText(/also receives/)).toBeNull();
    expect(within(review()).queryByRole("radiogroup")).toBeNull();
  });

  it("does not call a handler changed when only its last line break differs", () => {
    show(
      <TriggerDetails
        trigger={webhook({ handler: `${config.handler}\n` })}
        change={change({ purpose: "Other" })}
      />,
    );
    expect(within(review()).getByText("Not changed")).toBeVisible();
  });

  it("cannot approve an outdated change but can reject it", () => {
    show(
      <TriggerDetails
        trigger={webhook()}
        change={change({ purpose: "Other" }, { outdated: true })}
      />,
    );
    const section = within(review());
    expect(section.getByRole("button", { name: "Approve" })).toBeDisabled();
    expect(section.getByRole("button", { name: "Reject" })).toBeEnabled();
    expect(section.getByText(/must propose it again/)).toBeVisible();
  });

  it("explains a change that was replaced during the review", async () => {
    const user = userEvent.setup();
    fake.client.webhookProposals.approve.mockRejectedValue(
      new ORPCError("PROPOSAL_CHANGED", { defined: true, status: 409 }),
    );
    show(
      <TriggerDetails
        trigger={webhook()}
        change={change({ purpose: "Other" })}
      />,
    );
    await user.click(within(review()).getByRole("button", { name: "Approve" }));
    expect(
      await screen.findByText(/The agent replaced this proposal/),
    ).toBeVisible();
  });

  it("says when approving takes the signing key out of the secrets", () => {
    const trigger = webhook({
      secretKeys: ["HOOK_KEY"],
      webhook: {
        ...(webhook().webhook as NonNullable<TriggerDto["webhook"]>),
        signing: "shared",
        signingSecretKey: "HOOK_KEY",
        signingKeyGranted: true,
      },
    });
    const { update } = show(
      <TriggerDetails
        trigger={trigger}
        change={change({
          secrets: [{ name: "NEW_TOKEN", description: "" }],
        })}
      />,
    );
    expect(review()).toHaveTextContent(
      "Approving also removes HOOK_KEY from the secrets of the handler",
    );
    update(
      <TriggerDetails
        trigger={trigger}
        change={change({ purpose: "Other" })}
      />,
    );
    expect(review()).not.toHaveTextContent("Approving also removes");
  });
});

describe("Webhook an agent owns", () => {
  const owner = {
    agentId: AGENT,
    address: "0b0b0b",
    name: "Dev",
    archived: false,
  };

  it("is marked and links to its review instead of Edit", () => {
    show(<TriggerDetails trigger={webhook({ owner })} />);
    expect(screen.getByText("Not reviewed")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Edit" })).toBeNull();
    expect(screen.getByRole("link", { name: "Review" })).toHaveAttribute(
      "href",
      `/settings/integrations/webhooks/${WEBHOOK}/review`,
    );
  });

  it("is taken over with its secrets confirmed", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const base = webhook();
    show(
      <TriggerForm
        isTakeOver
        kind="webhook"
        trigger={webhook({
          owner,
          secretKeys: ["STATUS_TOKEN", "HOOK_KEY"],
          unusableKeys: ["STATUS_TOKEN"],
          webhook: {
            ...(base.webhook as NonNullable<TriggerDto["webhook"]>),
            signing: "shared",
            signingSecretKey: "HOOK_KEY",
          },
        })}
        onSaved={onSaved}
        onCancel={() => {}}
      />,
    );
    expect(await screen.findByLabelText("Use a shared secret")).toBeChecked();
    expect(screen.queryByRole("button", { name: "Test" })).toBeNull();
    expect(
      screen.getByText("Shared, no longer granted to the agent"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Take over" }));
    expect(fake.client.webhookProposals.takeOver).not.toHaveBeenCalled();
    expect(
      screen.getByText("Keep or remove each shared secret."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep STATUS_TOKEN" }));
    await waitFor(() => {
      expect(document.activeElement).toHaveTextContent(
        "STATUS_TOKENShared, kept",
      );
    });
    await user.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(sent(fake.client.webhookProposals.takeOver)).toMatchObject({
      triggerId: WEBHOOK,
      secretKeys: ["STATUS_TOKEN"],
      webhook: { signingSecret: { type: "existing", key: "HOOK_KEY" } },
    });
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
    declaredBy: { kind: "agent", id: AGENT, name: "Dev" },
    valueSetAt: new Date(0),
    grants: [grant("agent", AGENT), grant("trigger", WEBHOOK)],
    triggerNames: ["deploys", "releases"],
    createdAt: new Date(0),
  };
  fake.client.secrets.list.mockResolvedValue({ secrets: [secret] });
  const form = (
    <TriggerForm
      kind="webhook"
      trigger={webhook({
        webhook: {
          ...(webhook().webhook as NonNullable<TriggerDto["webhook"]>),
          signingState: "missing",
        },
      })}
      onSaved={() => {}}
      onCancel={() => {}}
    />
  );
  show(form);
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
          declaredBy: { kind: "agent", id: AGENT, name: "Dev" },
          valueSetAt: new Date(0),
          grants: [
            grant({ kind: "agent", id: AGENT }),
            grant({ kind: "trigger", id: WEBHOOK }),
            grant({ kind, id }),
          ],
          triggerNames: ["deploys"],
          createdAt: new Date(0),
        },
      ],
    });
    show(
      <TriggerForm
        kind="webhook"
        trigger={webhook({
          webhook: {
            ...(webhook().webhook as NonNullable<TriggerDto["webhook"]>),
            signingState: "missing",
          },
        })}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    await user.click(await screen.findByLabelText("Use a shared secret"));
    await user.click(screen.getByRole("combobox", { name: "Shared secret" }));
    await user.click(await screen.findByRole("option", { name: "HOOK_KEY" }));
    expect(
      screen.getByText(/can sign requests as the service/),
    ).toBeInTheDocument();
  },
);

it("focuses and announces a webhook that was just activated", async () => {
  show(
    <TriggerDetails
      trigger={webhook()}
      announcement="Activated the webhook."
    />,
  );
  expect(await screen.findByText("Activated the webhook.")).toHaveAttribute(
    "role",
    "status",
  );
  expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

it("says who approved the current version", () => {
  show(
    <TriggerDetails
      trigger={webhook()}
      approved={proposal(
        {},
        { status: "approved", decidedBy: "Ann", decidedAt: new Date() },
      )}
    />,
  );
  expect(screen.getByText("Approved by")).toBeVisible();
  expect(screen.getByText(/^Ann/)).toHaveTextContent("Proposed by");
});

it("lists pending proposals with links to their webhook pages", async () => {
  fake.client.webhookProposals.list.mockResolvedValue({
    webhooks: [
      {
        webhookId: proposal({}).id,
        name: "deploys",
        agentId: AGENT,
        state: "proposed",
      },
      { webhookId: WEBHOOK, name: "orders", agentId: AGENT, state: "change" },
      { webhookId: "c", name: "alerts", agentId: AGENT, state: "outdated" },
      { webhookId: "d", name: "old", agentId: AGENT, state: "unreviewed" },
    ],
  });
  show(<WebhookProposals />);
  const added = await screen.findByRole("link", { name: /deploys/ });
  expect(added).toHaveAttribute(
    "href",
    `/settings/integrations/webhooks/${proposal({}).id}`,
  );
  expect(within(added).getByText("Proposed")).toBeVisible();
  const changed = screen.getByRole("link", { name: /orders/ });
  expect(changed).toHaveAttribute(
    "href",
    `/settings/integrations/webhooks/${WEBHOOK}`,
  );
  expect(within(changed).getByText("Change to review")).toBeVisible();
  expect(screen.getByText("Outdated change")).toBeVisible();
  expect(screen.getByText("Not reviewed")).toBeVisible();
  expect(screen.queryByRole("searchbox")).toBeNull();
});

it("pages and searches a long list of webhooks to review", async () => {
  const user = userEvent.setup();
  fake.client.webhookProposals.list.mockResolvedValue({
    webhooks: Array.from({ length: 12 }, (_, index) => ({
      webhookId: `w${String(index)}`,
      name: `hook-${String(index)}`,
      agentId: AGENT,
      state: "proposed",
    })),
  });
  show(<WebhookProposals />);
  expect(await screen.findAllByRole("link", { name: /hook-/ })).toHaveLength(
    10,
  );
  await user.type(
    screen.getByRole("searchbox", { name: "Search webhooks to review" }),
    "hook-11",
  );
  expect(screen.getAllByRole("link", { name: /hook-/ })).toHaveLength(1);
});
