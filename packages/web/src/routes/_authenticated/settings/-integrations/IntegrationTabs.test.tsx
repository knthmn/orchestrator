import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: {
    integrations: { list: vi.fn() },
    oauth: { apps: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
const { IntegrationTabs } = await import("./IntegrationTabs");

beforeEach(() => {
  fake.client.oauth.apps.mockResolvedValue({ apps: [app] });
});

const app = { id: "app", credentialsRejectedAt: null, push: null };

function show(integrations: unknown[]) {
  fake.client.integrations.list.mockResolvedValue({ integrations });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <IntegrationTabs />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

const working = {
  account: null,
  credential: { valueSet: true },
  signingSecret: null,
  signingSecretDescription: null,
  signingSecretIgnoredAt: null,
  handlers: [{ paused: false, lastRunStatus: "delivered" }],
};
const account = { reconnectRequiredAt: null, inbound: null };

it.each([
  ["a missing credential", { ...working, credential: { valueSet: false } }],
  [
    "a missing signing secret",
    {
      ...working,
      signingSecret: { valueSet: false, recorded: false },
      signingSecretDescription: "Signing secret",
    },
  ],
  [
    "an ignored signing secret",
    { ...working, signingSecretIgnoredAt: new Date() },
  ],
  [
    "paused events",
    { ...working, handlers: [{ paused: true, lastRunStatus: null }] },
  ],
  [
    "a failed last event",
    { ...working, handlers: [{ paused: false, lastRunStatus: "failed" }] },
  ],
  [
    "a rejected last event",
    {
      ...working,
      handlers: [
        { paused: false, lastRunStatus: "empty", lastEventRejected: true },
      ],
    },
  ],
  [
    "an account to reconnect",
    { account: { ...account, reconnectRequiredAt: new Date() } },
  ],
  [
    "stopped inbound mail",
    { account: { ...account, inbound: { error: "Refused" } } },
  ],
])("marks Connections for %s", async (_name, connection) => {
  show([connection]);
  expect(
    await screen.findByRole("link", { name: "Connections 1 Needs attention" }),
  ).toHaveAttribute("href", "/settings/integrations");
  expect(
    await screen.findByRole("link", { name: "OAuth apps 1" }),
  ).toHaveAttribute("href", "/settings/integrations/oauth-apps");
});

it("keeps Connections quiet when every connection works", async () => {
  show([
    working,
    { kind: "oauth", account },
    { kind: "oauth", account: null, credential: { valueSet: false } },
  ]);
  expect(
    await screen.findByRole("link", { name: "Connections 3" }),
  ).toBeVisible();
});

it.each([
  ["rejected credentials", { ...app, credentialsRejectedAt: new Date() }],
  [
    "a push rejected after the last accepted one",
    {
      ...app,
      push: { rejectedAt: new Date(2000), lastPushAt: new Date(1000) },
    },
  ],
])("marks OAuth apps for %s", async (_name, broken) => {
  fake.client.oauth.apps.mockResolvedValue({ apps: [broken] });
  show([working]);
  expect(
    await screen.findByRole("link", { name: "OAuth apps 1 Needs attention" }),
  ).toBeVisible();
});

it("keeps OAuth apps quiet once a push is accepted again", async () => {
  fake.client.oauth.apps.mockResolvedValue({
    apps: [
      {
        ...app,
        push: { rejectedAt: new Date(1000), lastPushAt: new Date(2000) },
      },
    ],
  });
  show([working]);
  expect(
    await screen.findByRole("link", { name: "OAuth apps 1" }),
  ).toBeVisible();
});
