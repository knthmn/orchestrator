import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import { POOL_IDS } from "@/testModelPools";

mockElementSize();

const fake = vi.hoisted(() => ({
  navigate: vi.fn(),
  client: {
    secrets: {
      list: vi.fn(),
      history: vi.fn(),
      grant: vi.fn(),
      revoke: vi.fn(),
    },
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: { list: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ secretId: SECRET_ID }),
    useNavigate: () => fake.navigate,
  }),
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/agents">{children}</a>
  ),
}));

const SECRET_ID = "00000000-0000-4000-8000-000000000002";
const { Route } = await import("../secrets/$secretId");
const SecretPage = Route.options.component as ComponentType;

const scope: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "web",
  name: "Web",
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(),
};
const dev: AgentDto = {
  id: "00000000-0000-4000-8000-0000000000a1",
  address: "a1a1a1",
  name: "Dev",
  createdByAgentId: null,
  tags: [],
  role: "Developer",
  kind: "general",
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: scope.id,
  managesScope: false,
  administrator: false,
  administratorGrantedAt: null,
  administratorGrantedBy: null,
  archivedAt: null,
  createdAt: new Date(0),
};
const secret: SecretDto = {
  id: SECRET_ID,
  key: "npm-token",
  description: "Publishes packages",
  declaredBy: null,
  valueSetAt: new Date(),
  grants: [],
  triggerNames: [],
  createdAt: new Date(),
};

beforeEach(() => {
  fake.client.secrets.list.mockReset().mockResolvedValue({ secrets: [secret] });
  fake.client.secrets.history
    .mockReset()
    .mockResolvedValue({ events: [], hasMore: false });
  fake.client.secrets.grant.mockReset().mockResolvedValue(secret);
  fake.client.secrets.revoke.mockReset().mockResolvedValue(secret);
  fake.client.agents.list.mockReset().mockResolvedValue({ agents: [dev] });
  fake.client.scopes.list.mockReset().mockResolvedValue({ scopes: [scope] });
  fake.client.triggers.list.mockReset().mockResolvedValue({
    triggers: [
      {
        id: "00000000-0000-4000-8000-0000000000d1",
        name: "release-digest",
        owner: null,
      },
      {
        id: "00000000-0000-4000-8000-0000000000d2",
        name: "dev-reminder",
        owner: { agentId: dev.id, address: dev.address, name: "Dev" },
      },
    ],
  });
});

function show() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <SecretPage />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

it("starts with nobody and grants access to a scope and a person trigger", async () => {
  const user = userEvent.setup();
  show();
  expect(
    await screen.findByText("Nobody can use this secret yet."),
  ).toBeVisible();

  await user.click(screen.getByRole("button", { name: "Add access" }));
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).getByText(/Commands receive the value and can copy it/),
  ).toBeVisible();
  await user.click(within(dialog).getByLabelText("Recipients"));
  await user.click(await screen.findByRole("option", { name: /^Web/ }));
  expect(screen.getByRole("option", { name: /^release-digest/ })).toBeVisible();
  expect(screen.queryByRole("option", { name: /^dev-reminder/ })).toBeNull();
  await user.click(screen.getByRole("option", { name: /^release-digest/ }));
  await user.keyboard("{Escape}");
  await user.click(within(dialog).getByRole("button", { name: "Add access" }));

  await waitFor(() => {
    expect(fake.client.secrets.grant).toHaveBeenCalled();
  });
  expect(fake.client.secrets.grant.mock.calls[0]?.[0]).toEqual({
    secretId: SECRET_ID,
    recipients: [
      { kind: "scope", id: scope.id },
      { kind: "trigger", id: "00000000-0000-4000-8000-0000000000d1" },
    ],
  });
});

it("revokes a grant after confirmation and shows its history", async () => {
  const grantedAt = new Date();
  fake.client.secrets.list.mockResolvedValue({
    secrets: [
      {
        ...secret,
        grants: [
          {
            id: "00000000-0000-4000-8000-0000000000b1",
            recipient: { kind: "agent", id: dev.id, name: "Dev" },
            isWebhook: false,
            agentCount: null,
            grantedBy: { kind: "person", id: "user-1", name: "Kent" },
            grantedAt,
          },
        ],
      },
    ],
  });
  fake.client.secrets.history.mockResolvedValue({
    events: [
      {
        id: "00000000-0000-4000-8000-0000000000c1",
        recipient: { kind: "agent", id: dev.id, name: "Dev" },
        change: "granted",
        level: null,
        actor: { kind: "person", id: "user-1", name: "Kent" },
        createdAt: grantedAt,
      },
    ],
    hasMore: false,
  });
  const user = userEvent.setup();
  show();
  expect(await screen.findByText(/Granted to/)).toHaveTextContent(
    "Granted to Dev @ Web",
  );

  await user.click(
    screen.getByRole("button", {
      name: "Access actions for Dev @ Web on npm-token",
    }),
  );
  await user.click(
    await screen.findByRole("menuitem", { name: "Revoke access" }),
  );
  const confirm = await screen.findByRole("alertdialog");
  expect(confirm).toHaveTextContent(
    "Dev @ Web can no longer use npm-token, unless another grant names it or its scope. Copies already made stay.",
  );
  await user.click(
    within(confirm).getByRole("button", { name: "Revoke access" }),
  );

  await waitFor(() => {
    expect(fake.client.secrets.revoke).toHaveBeenCalled();
  });
  expect(fake.client.secrets.revoke.mock.calls[0]?.[0]).toEqual({
    secretId: SECRET_ID,
    grantId: "00000000-0000-4000-8000-0000000000b1",
  });
});
