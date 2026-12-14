import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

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
      identities: vi.fn(),
      recentAccounts: vi.fn(),
      addIdentity: vi.fn(),
      removeIdentity: vi.fn(),
    },
    scopes: { list: vi.fn() },
    secrets: { list: vi.fn() },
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
const { Route } = await import("../integrations/index");

it("keeps the integration list, People draft, focus and new action usable after a list refresh fails", async () => {
  fake.client.integrations.list.mockResolvedValue({
    integrations: [
      {
        id: "integration-example",
        scopeId: "scope-example",
        kind: "fake",
        kindName: "Fake",
        name: "Example connection",
        authMode: "token",
        includeDescendants: true,
        commandGrants: [],
        agent: null,
        credential: {
          valueSet: true,
        },
        credentialDescription: "Example token",
        signingSecret: null,
        signingSecretDescription: null,
        signingSecretIgnoredAt: null,
        allowUnknownSenders: false,
        configFields: [],
        hasConfigChanges: false,
        configRevision: "revision-example",
        scopeObjects: [],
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
  fake.client.integrations.identities.mockResolvedValue({ identities: [] });
  fake.client.integrations.recentAccounts.mockResolvedValue({
    accounts: [],
    windowDays: 30,
    messageLimit: 500,
  });
  fake.client.scopes.list.mockResolvedValue({
    scopes: [
      {
        id: "scope-example",
        parentId: null,
        slug: "example",
        name: "Example",
        color: "gray",
        instructions: "",
        defaultAgentId: null,
        createdAt: new Date(),
      },
    ],
  });
  fake.client.secrets.list.mockResolvedValue({ secrets: [] });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const Page = Route.options.component;
  if (Page === undefined) throw new Error("Missing route component");
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Link a Fake account" }),
  );
  await user.click(screen.getByRole("button", { name: "Enter account ID" }));
  const draft = screen.getByLabelText("Account ID");
  await user.type(draft, "example-account");
  fake.client.integrations.list.mockRejectedValue(new Error("offline"));
  await act(async () => {
    await queryClient.refetchQueries();
  });
  await waitFor(() => {
    expect(
      screen.getByText("Integrations could not be refreshed."),
    ).toBeVisible();
  });
  expect(draft).toHaveValue("example-account");
  expect(draft).toHaveFocus();
  expect(
    screen.getByRole("link", { name: /Example connection/ }),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "New integration" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});
