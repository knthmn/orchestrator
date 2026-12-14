import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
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
import type { TriggerDto } from "@/definitions/trigger.defn";
import { POOL_IDS } from "@/testModelPools";

mockElementSize();

const fake = vi.hoisted(() => ({
  client: {
    secrets: {
      list: vi.fn(),
      previewCreate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { agentId: string };
  }) => <a href={`/agents/${params.agentId}`}>{children}</a>,
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { SecretDialog } = await import("./SecretDialog");

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const WEB_ID = "00000000-0000-4000-8000-000000000002";
const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: WEB_ID,
    parentId: ROOT_ID,
    slug: "web",
    name: "Web",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(),
  },
];

const ann = agent("00000000-0000-4000-8000-0000000000a1", "Ann");
const bob = agent("00000000-0000-4000-8000-0000000000b2", "Bob");
const wes = agent("00000000-0000-4000-8000-0000000000c3", "Wes", WEB_ID);

function agent(id: string, name: string, scopeId = ROOT_ID): AgentDto {
  return {
    id,
    name,
    address: name.toLowerCase().padEnd(6, "0"),
    createdByAgentId: null,
    tags: [],
    role: "",
    kind: "general",
    instructions: "",
    poolId: POOL_IDS.medium,
    viewLevel: "team",
    scopeId,
    managesScope: false,
    archivedAt: null,
    createdAt: new Date(),
  };
}

const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000001",
  scopeId: "00000000-0000-4000-8000-000000000001",
  key: "github",
  description: "GitHub token",
  includeChildScopes: true,
  reachChangedAt: null,
  reachChangedBy: null,
  valueSetAt: null,
  agentIds: [ann.id],
  grants: [],
  triggerNames: [],
  createdAt: new Date(),
};

function renderWithProviders(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{node}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fake.client.secrets.update.mockReset();
  fake.client.secrets.update.mockResolvedValue(secret);
  fake.client.secrets.previewCreate
    .mockReset()
    .mockResolvedValue({ previewToken: "draft-token", displacedAgentIds: [] });
  fake.client.secrets.create.mockReset();
  fake.client.secrets.create.mockResolvedValue(secret);
});

describe("SecretDialog", () => {
  it("sends only the grants the user changed", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithProviders(
      <SecretDialog
        secret={secret}
        agents={[ann, bob]}
        scopes={scopes}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
    );

    await user.clear(screen.getByLabelText("Description"));
    await user.type(screen.getByLabelText("Description"), "Token");
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith("github");
    });
    expect(fake.client.secrets.update.mock.calls[0]?.[0]).toEqual({
      secretId: secret.id,
      description: "Token",
      grant: [],
      revoke: [],
    });

    await toggleAgent(user, "Bob");
    await toggleAgent(user, "Ann");
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(fake.client.secrets.update).toHaveBeenCalledTimes(2);
    });
    expect(fake.client.secrets.update.mock.calls[1]?.[0]).toMatchObject({
      grant: [bob.id],
      revoke: [ann.id],
    });
  });

  it("shows grant provenance and previews recursive removal without removing independent access", async () => {
    const user = userEvent.setup();
    const provenance = {
      grantedByAgentId: null,
      grantedByUserId: "alex",
      grantedByName: "Alex",
      grantedAt: new Date("2026-12-01T12:00:00Z"),
      delegated: false,
    };
    const grants = [
      { ...provenance, id: "one", agentId: ann.id },
      {
        ...provenance,
        id: "two",
        agentId: bob.id,
        grantedByAgentId: ann.id,
        grantedByUserId: null,
        delegated: true,
      },
      { ...provenance, id: "three", agentId: bob.id },
    ];
    renderWithProviders(
      <SecretDialog
        secret={{ ...secret, agentIds: [ann.id, bob.id], grants }}
        agents={[ann, bob]}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Granted by/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Grant history/ }));
    await user.click(
      screen.getByRole("button", { name: "Grant details for Ann" }),
    );
    const annDetails = screen.getByRole("region", {
      name: "Grant details for Ann",
    });
    expect(within(annDetails).getAllByText(/Granted by/)).toHaveLength(1);
    expect(
      within(annDetails).getByText("Passed on: 1 grant"),
    ).toBeInTheDocument();
    expect(annDetails.querySelector("time")).toHaveAttribute(
      "datetime",
      provenance.grantedAt.toISOString(),
    );
    expect(annDetails.querySelector("time")?.parentElement).toHaveAttribute(
      "aria-description",
      expect.stringContaining("2026"),
    );
    expect(
      screen
        .getByRole("button", { name: "Grant details for Bob" })
        .closest("li"),
    ).toHaveTextContent("2 grant sources");
    expect(
      screen
        .getByRole("button", { name: "Grant details for Bob" })
        .parentElement?.querySelector("time"),
    ).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Grant details for Bob" }),
    );
    const bobDetails = screen.getByRole("region", {
      name: "Grant details for Bob",
    });
    expect(within(bobDetails).getAllByText(/Granted by/)).toHaveLength(2);
    expect(
      within(bobDetails).getByRole("link", { name: "Ann" }),
    ).toHaveAttribute("href", `/agents/${ann.id}`);
    await user.click(
      screen.getByRole("button", { name: "Close grant details" }),
    );
    expect(
      screen.getByRole("button", { name: "Grant details for Bob" }),
    ).toHaveFocus();
    await user.click(screen.getByRole("button", { name: /Grant history/ }));
    await toggleAgent(user, "Ann");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saving also removes 1 passed-on grant.",
    );
    await user.click(screen.getByRole("button", { name: /Grant history/ }));
    await user.click(
      screen.getByRole("button", { name: "Grant details for Bob" }),
    );
    expect(
      screen.getByText(/Removed with its issuing grant/),
    ).toBeInTheDocument();
    await user.type(
      screen.getByRole("searchbox", { name: "Search grant history" }),
      "no match",
    );
    expect(screen.getByText("No matching recipients")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Saving also removes 1 passed-on grant.",
    );
    expect(
      screen.getByRole("combobox", { name: "Agents that can use it" }),
    ).toHaveTextContent("Bob");
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(fake.client.secrets.update).toHaveBeenCalled();
    });
    expect(fake.client.secrets.update.mock.calls[0]?.[0]).toMatchObject({
      revoke: [ann.id],
      grant: [],
    });
  });

  it("keeps large grant history optional, searchable and paged without changing access", async () => {
    const user = userEvent.setup();
    const recipients = Array.from({ length: 81 }, (_, index) =>
      agent(
        `00000000-0000-4000-8000-${String(index + 10).padStart(12, "0")}`,
        `Recipient ${String(index + 1).padStart(2, "0")}`,
      ),
    );
    const grants = recipients.flatMap((recipient, index) => [
      {
        id: `grant-${index}`,
        agentId: recipient.id,
        grantedByAgentId: null,
        grantedByUserId: "admin",
        grantedByName: index === 80 ? "Special issuer" : "Workspace admin",
        grantedAt: new Date("2026-12-01T12:00:00Z"),
        delegated: false,
      },
    ]);
    const large = {
      ...secret,
      agentIds: recipients.map((recipient) => recipient.id),
      grants,
    };
    renderWithProviders(
      <SecretDialog
        secret={large}
        agents={recipients}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const disclosure = screen.getByRole("button", { name: /Grant history/ });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.queryByRole("list", { name: "Grant recipients" }),
    ).not.toBeInTheDocument();
    await user.click(disclosure);
    const history = screen.getByRole("list", { name: "Grant recipients" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(20);
    expect(
      within(history).getByRole("link", { name: "Recipient 01" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Grant recipients" }),
      ).toHaveFocus();
    });
    expect(within(history).getAllByRole("listitem")).toHaveLength(20);
    expect(
      within(history).getByRole("link", { name: "Recipient 21" }),
    ).toBeInTheDocument();
    expect(
      within(history).queryByRole("link", { name: "Recipient 01" }),
    ).not.toBeInTheDocument();
    const search = screen.getByRole("searchbox", {
      name: "Search grant history",
    });
    await user.type(search, "Recipient 81");
    expect(screen.getByText("1–1 of 1")).toBeInTheDocument();
    expect(within(history).getAllByRole("listitem")).toHaveLength(1);
    expect(
      within(history).getByRole("link", { name: "Recipient 81" }),
    ).toHaveAttribute("href", `/agents/${recipients[80]?.id}`);
    await user.clear(search);
    await user.type(search, "Special issuer");
    expect(
      within(history).getByRole("link", { name: "Recipient 81" }),
    ).toBeInTheDocument();
    await user.clear(search);
    expect(
      within(history).getByRole("link", { name: "Recipient 01" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Page 5" }));
    expect(within(history).getAllByRole("listitem")).toHaveLength(1);
    expect(
      within(history).getByRole("link", { name: "Recipient 81" }),
    ).toBeInTheDocument();
    await user.click(disclosure);
    await user.click(screen.getByRole("button", { name: "Save secret" }));
    await waitFor(() => {
      expect(fake.client.secrets.update).toHaveBeenCalled();
    });
    expect(fake.client.secrets.update.mock.calls[0]?.[0]).toEqual({
      secretId: secret.id,
      description: secret.description,
      grant: [],
      revoke: [],
    });
  });

  it("groups recipients by scope and announces missing history once per group", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SecretDialog
        secret={{ ...secret, agentIds: [ann.id, bob.id, wes.id] }}
        agents={[ann, bob, wes]}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Grant history/ }));
    expect(
      screen.getByRole("region", { name: "Organization" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Web" })).toBeInTheDocument();
    expect(
      screen.getAllByText("Some grants have no recorded issuer or date."),
    ).toHaveLength(2);
    expect(
      screen.queryByText("Granted before grants were recorded"),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Grant details for Ann" }),
    );
    expect(
      within(
        screen.getByRole("region", { name: "Grant details for Ann" }),
      ).getByText("0 recorded grants"),
    ).toBeInTheDocument();
  });

  it("opens grant audit and details with the keyboard and returns focus", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SecretDialog
        secret={secret}
        agents={[ann]}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const history = screen.getByRole("button", { name: /Grant history/ });
    await user.click(screen.getByLabelText("Description"));
    await user.tab();
    history.focus();
    expect(history).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(history).toHaveAttribute("aria-expanded", "true");
    });
    const details = screen.getByRole("button", {
      name: "Grant details for Ann",
    });
    details.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(
        screen.getByRole("region", { name: "Grant details for Ann" }),
      ).toHaveFocus();
    });
    const close = screen.getByRole("button", { name: "Close grant details" });
    close.focus();
    await user.keyboard(" ");
    expect(details).toHaveFocus();
    history.focus();
    await user.keyboard(" ");
    await waitFor(() => {
      expect(history).toHaveAttribute("aria-expanded", "false");
    });
  });

  it("defaults new secrets to local grants and clears child selections when narrowed", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SecretDialog
        agents={[ann, wes]}
        scopes={scopes}
        existingSecrets={[{ ...secret, id: "child-key", scopeId: WEB_ID }]}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const reach = screen.getByLabelText("Allow grants in");
    expect(reach).toHaveTextContent("This scope only");
    await user.type(screen.getByLabelText("Key"), "github");
    await chooseOption(user, reach, "Include child scopes");
    expect(screen.getByText("A nearer secret has this key.")).toBeVisible();
    await user.clear(screen.getByLabelText("Key"));
    await user.type(screen.getByLabelText("Key"), "publish");
    await user.click(
      screen.getByRole("combobox", { name: /Agents that can use it/ }),
    );
    await user.click(await screen.findByRole("option", { name: "Wes, Web" }));
    await user.keyboard("{Escape}");
    await chooseOption(user, reach, "This scope only");
    await chooseOption(user, reach, "Include child scopes");
    await user.click(screen.getByRole("button", { name: "Create secret" }));
    expect(fake.client.secrets.create.mock.calls[0]?.[0]).toMatchObject({
      includeChildScopes: true,
      agentIds: [],
    });
  });

  it("previews the exact existing grants shadowed by a new local-only secret", async () => {
    const user = userEvent.setup();
    fake.client.secrets.previewCreate.mockResolvedValue({
      previewToken: "shadow-token",
      displacedAgentIds: [wes.id],
    });
    renderWithProviders(
      <SecretDialog
        defaultScopeId={WEB_ID}
        agents={[wes]}
        scopes={scopes}
        existingSecrets={[
          { ...secret, agentIds: [wes.id], triggerNames: ["Publish site"] },
        ]}
        triggers={[
          {
            id: "publishing",
            scopeId: WEB_ID,
            name: "Publish site",
          } as TriggerDto,
        ]}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("Key"), "github");
    expect(
      await screen.findByText(
        "Agent in Web: Loses access to the inherited secret",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Trigger in Web: Keeps its grant on the original secret",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Allow grants in")).toHaveTextContent(
      "This scope only",
    );
    await user.click(screen.getByRole("button", { name: "Create secret" }));
    expect(fake.client.secrets.create.mock.calls[0]?.[0]).toMatchObject({
      includeChildScopes: false,
      agentIds: [],
      previewToken: "shadow-token",
    });
  });

  it("creates a secret in a scope and offers only the agents in it", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    renderWithProviders(
      <SecretDialog
        agents={[ann, wes]}
        scopes={scopes}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
    );

    await toggleAgent(user, "Ann");
    await chooseOption(
      user,
      screen.getByLabelText("Scope"),
      "Web, Organization",
    );
    await user.click(
      screen.getByRole("combobox", { name: /Agents that can use it/ }),
    );
    expect(
      screen.queryByRole("option", { name: "Ann, Organization" }),
    ).toBeNull();
    await user.click(await screen.findByRole("option", { name: "Wes, Web" }));
    await user.keyboard("{Escape}");
    await user.type(screen.getByLabelText("Key"), "github");
    await user.click(screen.getByRole("button", { name: "Create secret" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(fake.client.secrets.create.mock.calls[0]?.[0]).toEqual({
      scopeId: WEB_ID,
      includeChildScopes: false,
      previewToken: "draft-token",
      key: "github",
      description: "",
      agentIds: [wes.id],
    });
  });
});

async function toggleAgent(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(
    screen.getByRole("combobox", { name: /Agents that can use it/ }),
  );
  await user.click(
    await screen.findByRole("option", { name: `${name}, Organization` }),
  );
  await user.keyboard("{Escape}");
}
