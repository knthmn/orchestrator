import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type {
  ExternalIdentityDto,
  IntegrationDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      list: vi.fn(),
      identities: vi.fn(),
      setAllowUnknownSenders: vi.fn(),
      addIdentity: vi.fn(),
      removeIdentity: vi.fn(),
      revealSigningSecret: vi.fn(),
      resetSigningSecret: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/scopes">{children}</a>
  ),
}));

const { IntegrationList } = await import("./IntegrationList");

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
  for (const mock of Object.values(fake.client.integrations)) mock.mockReset();
});

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const TEAM_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: TEAM_ID,
    parentId: ROOT_ID,
    slug: "team",
    name: "Team",
    defaultAgentId: null,
    createdAt: new Date(),
  },
];

const integration: IntegrationDto = {
  id: "i1",
  scopeId: TEAM_ID,
  kind: "fake",
  kindName: "Fake",
  agent: null,
  credential: { key: "fake-token", scopeId: ROOT_ID, valueSet: true },
  credentialDescription: "Token of the fake service",
  signingSecret: null,
  signingSecretDescription: null,
  signingSecretIgnoredAt: null,
  allowUnknownSenders: false,
  configFields: [],
  scopeObjects: [],
  handlers: [
    {
      name: "events",
      type: "webhook",
      purpose: "Events from the fake service",
      triggerId: "t1",
      webhookUrl: "https://app.test/api/webhooks/abc",
      paused: false,
      lastRunAt: null,
      lastRunStatus: null,
    },
  ],
  tools: [{ name: "fake_post", description: "Post a comment." }],
  createdAt: new Date(),
};

describe("IntegrationList", () => {
  it("lists integrations per scope with their credential, handlers and tools", () => {
    renderWithProviders(
      <IntegrationList
        integrations={[integration]}
        scopes={scopes}
        identities={[]}
        onAction={vi.fn()}
      />,
    );
    const team = screen.getByRole("region", { name: "Team" });
    expect(team).toHaveTextContent("Fake");
    expect(team).toHaveTextContent("Credential fake-token");
    expect(team).toHaveTextContent("https://app.test/api/webhooks/abc");
    expect(team).toHaveTextContent("fake_post");
    expect(screen.queryByRole("region", { name: "Organization" })).toBeNull();
  });

  it("offers edit and delete, and shows the signing secret on request", async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    fake.client.integrations.revealSigningSecret.mockResolvedValue({
      key: "fake-signing",
      value: "secret_abc",
    });
    renderWithProviders(
      <IntegrationList
        integrations={[
          {
            ...integration,
            signingSecret: {
              key: "fake-signing",
              scopeId: ROOT_ID,
              valueSet: true,
              recorded: true,
            },
            signingSecretDescription: "Signing secret of the fake service",
          },
        ]}
        scopes={scopes}
        identities={[]}
        onAction={onAction}
      />,
    );
    const team = screen.getByRole("region", { name: "Team" });
    expect(team).toHaveTextContent("Signing secret fake-signing");
    expect(team).not.toHaveTextContent("secret_abc");
    await user.click(
      within(team).getByRole("button", {
        name: "Show the signing secret of Fake",
      }),
    );
    expect(await within(team).findByText("secret_abc")).toBeVisible();
    await user.click(
      within(team).getByRole("button", {
        name: "Hide the signing secret of Fake",
      }),
    );
    expect(team).not.toHaveTextContent("secret_abc");
    expect(
      fake.client.integrations.revealSigningSecret.mock.calls[0]?.[0],
    ).toEqual({ integrationId: "i1" });

    await user.click(
      screen.getByRole("button", { name: "Edit the Fake integration" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Delete the Fake integration" }),
    );
    expect(onAction.mock.calls.map(([action]) => action as string)).toEqual([
      "edit",
      "delete",
    ]);
  });

  it("says when a new signing secret was ignored, and resets it", async () => {
    const user = userEvent.setup();
    fake.client.integrations.resetSigningSecret
      .mockRejectedValueOnce(
        new ORPCError("SIGNING_SECRET_SHARED", {
          defined: true,
          status: 409,
          data: { kind: "other" },
        }),
      )
      .mockResolvedValueOnce(undefined);
    renderWithProviders(
      <IntegrationList
        integrations={[
          {
            ...integration,
            signingSecret: {
              key: "fake-signing",
              scopeId: ROOT_ID,
              valueSet: true,
              recorded: false,
            },
            signingSecretDescription: "Signing secret of the fake service",
            signingSecretIgnoredAt: new Date("2026-11-07T10:00:00Z"),
          },
        ]}
        scopes={scopes}
        identities={[]}
        onAction={vi.fn()}
      />,
    );
    expect(
      screen.getByText(/The service sent a new signing secret on/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Show/ })).toBeNull();
    await user.click(
      screen.getByRole("button", { name: "Reset signing secret of Fake" }),
    );
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(
      await screen.findByText(/Another integration uses this secret/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => {
      expect(fake.client.integrations.resetSigningSecret).toHaveBeenCalledTimes(
        2,
      );
    });
    expect(
      fake.client.integrations.resetSigningSecret.mock.calls[1]?.[0],
    ).toEqual({ integrationId: "i1" });
  });

  it("says when there are none", () => {
    renderWithProviders(
      <IntegrationList
        integrations={[]}
        scopes={scopes}
        identities={[]}
        onAction={vi.fn()}
      />,
    );
    expect(screen.getByText(/No integrations yet\./)).toBeInTheDocument();
  });

  it("toggles unknown senders and manages people per kind", async () => {
    const user = userEvent.setup();
    const alex: ExternalIdentityDto = {
      kind: "fake",
      externalUserId: "u1",
      handle: "alex",
      user: { id: "user-1", name: "Ann" },
    };
    fake.client.integrations.setAllowUnknownSenders.mockResolvedValue(
      undefined,
    );
    fake.client.integrations.removeIdentity.mockResolvedValue(undefined);
    fake.client.integrations.addIdentity
      .mockRejectedValueOnce(
        new ORPCError("IDENTITY_EXISTS", { defined: true, status: 409 }),
      )
      .mockResolvedValueOnce({ ...alex, externalUserId: "u2", handle: null });
    renderWithProviders(
      <IntegrationList
        integrations={[integration]}
        scopes={scopes}
        identities={[alex]}
        onAction={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("checkbox", {
        name: "Wake the default agent for people not listed under People",
      }),
    );
    await waitFor(() => {
      expect(
        fake.client.integrations.setAllowUnknownSenders.mock.calls[0]?.[0],
      ).toEqual({ integrationId: "i1", allow: true });
    });

    const people = screen.getByRole("region", { name: "People" });
    expect(people).toHaveTextContent("u1 · alex · is Ann");
    await user.click(within(people).getByRole("button", { name: "Remove u1" }));
    expect(fake.client.integrations.removeIdentity.mock.calls[0]?.[0]).toEqual({
      kind: "fake",
      externalUserId: "u1",
    });

    await user.click(within(people).getByRole("button", { name: "Add as me" }));
    expect(await screen.findByText("Enter the account ID.")).toBeVisible();
    await user.type(within(people).getByLabelText("Account ID"), " u2 ");
    await user.click(within(people).getByRole("button", { name: "Add as me" }));
    expect(
      await screen.findByText("This account is already listed."),
    ).toBeVisible();
    await user.click(within(people).getByRole("button", { name: "Add as me" }));
    await waitFor(() => {
      expect(fake.client.integrations.addIdentity).toHaveBeenCalledTimes(2);
    });
    expect(fake.client.integrations.addIdentity.mock.calls[1]?.[0]).toEqual({
      kind: "fake",
      externalUserId: "u2",
    });
  });
});
