import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";

mockElementSize();
const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      list: vi.fn(),
      kinds: vi.fn(),
    },
    triggers: {
      list: vi.fn(() => Promise.resolve({ triggers: [] })),
    },
    scopes: { list: vi.fn() },
    agents: { list: vi.fn() },
    oauth: {
      apps: vi.fn(),
    },
  },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => ({}),
    useNavigate: () => vi.fn(),
  }),
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/scopes/example">{children}</a>
  ),
}));
const { Route: ConnectionsRoute } = await import("../integrations/index");

beforeEach(() => {
  fake.client.integrations.list.mockResolvedValue({
    integrations: [
      {
        id: "integration-example",
        kind: "fake",
        kindName: "Fake",
        name: "Example connection",
        authMode: "token",
        grants: [],
        eventAgent: null,
        credential: {
          valueSet: true,
        },
        credentialDescription: "Example token",
        signingSecret: null,
        signingSecretDescription: null,
        signingSecretIgnoredAt: null,
        connectedAccount: null,
        serviceHost: null,
        allowUnknownSenders: false,
        configFields: [],
        hasConfigChanges: false,
        configRevision: "revision-example",
        handlers: [],
        tools: [],
        account: null,
        createdAt: new Date(),
      },
    ],
  });
  fake.client.integrations.kinds.mockResolvedValue({
    kinds: [
      {
        kind: "fake",
        name: "Fake",
        configFields: [],
        credentialDescription: "Example token",
        signingSecretDescription: null,
      },
    ],
  });
  fake.client.scopes.list.mockResolvedValue({
    scopes: [
      {
        id: "scope-example",
        slug: "example",
        name: "Example",
        color: "gray",
        instructions: "",
        trustPolicy: "",
        createdAt: new Date(),
      },
    ],
  });
  fake.client.agents.list.mockResolvedValue({ agents: [] });
  fake.client.oauth.apps.mockResolvedValue({ apps: [], redirectUri: "" });
});

function show(Page: ComponentType | undefined) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  if (Page === undefined) throw new Error("Missing route component");
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

it("keeps the connection list and new action usable after a refresh fails", async () => {
  const queryClient = show(ConnectionsRoute.options.component);
  await screen.findByRole("link", { name: /Example connection/ });
  fake.client.integrations.list.mockRejectedValue(new Error("offline"));
  await act(async () => {
    await queryClient.refetchQueries();
  });
  expect(
    await screen.findByText("Connections could not be refreshed."),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: /Example connection/ }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "New connection" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});
