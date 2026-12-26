import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { OAuthAppDto } from "@/definitions/oauth.defn";

const fake = vi.hoisted(() => ({
  search: {} as { q?: string; app?: string },
  navigate: vi.fn(),
  client: {
    integrations: { list: vi.fn() },
    triggers: { list: vi.fn(() => Promise.resolve({ triggers: [] })) },
    oauth: {
      apps: vi.fn(),
      createApp: vi.fn(),
      updateApp: vi.fn(),
      deleteApp: vi.fn(),
      discover: vi.fn(),
    },
  },
}));
vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => fake.search,
    useNavigate: () => fake.navigate,
  }),
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params?: { integrationId: string };
  }) => (
    <a href={to.replace("$integrationId", params?.integrationId ?? "")}>
      {children}
    </a>
  ),
}));
const { Route } = await import("../integrations/oauth-apps");

const app: OAuthAppDto = {
  id: "00000000-0000-4000-8000-000000000001",
  provider: "generic",
  name: "Design tool",
  issuerUrl: null,
  clientId: "client",
  clientSecretSet: true,
  authorizationEndpoint: "https://auth.example.test/authorize",
  tokenEndpoint: "https://auth.example.test/token",
  revocationEndpoint: null,
  userinfoEndpoint: null,
  scopes: "files.read",
  resourceOrigins: [],
  clientAuth: "header",
  pkce: true,
  extraParameters: [],
  identity: "none",
  identityIdField: "id",
  identityLabelField: "email",
  tokensExpire: true,
  credentialsRejectedAt: null,
  push: null,
  connections: [{ id: "c1", name: "Design files" }],
  createdAt: new Date(0),
};
const signIn: OAuthAppDto = {
  ...app,
  id: "00000000-0000-4000-8000-000000000002",
  provider: "github",
  name: "GitHub sign-in",
  connections: [],
  credentialsRejectedAt: new Date(0),
};

beforeEach(() => {
  fake.search = {};
  fake.navigate.mockReset();
  fake.client.integrations.list.mockResolvedValue({ integrations: [] });
  fake.client.oauth.apps.mockResolvedValue({
    apps: [app, signIn],
    redirectUri: "https://app.test/oauth/callback",
  });
});

async function show() {
  const Page = Route.options.component;
  if (Page === undefined) throw new Error("Missing route component");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return screen.findByRole("table", { name: "OAuth apps", hidden: true });
}

it("shows what uses each app and its problem", async () => {
  const table = await show();
  const custom = within(
    within(table).getByRole("row", { name: /Design tool/ }),
  );
  for (const link of custom.getAllByRole("link", { name: "Design files" }))
    expect(link).toHaveAttribute("href", "/settings/integrations/c1");
  expect(custom.queryByText("Credentials rejected")).toBeNull();
  const github = within(within(table).getByRole("row", { name: /GitHub/ }));
  for (const link of github.getAllByRole("link", { name: "People" }))
    expect(link).toHaveAttribute("href", "/settings/people");
  expect(github.getByText("Credentials rejected")).toBeVisible();
});

it("opens the edit dialog from the menu through the URL", async () => {
  await show();
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: "Actions for Design tool" }),
  );
  await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
  expect(fake.navigate).toHaveBeenCalledWith({
    search: { app: app.id },
    resetScroll: false,
  });
});

it("shows the app named in the URL and clears it on close without a history entry", async () => {
  fake.search = { q: "design", app: app.id };
  await show();
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getByLabelText("Name")).toHaveValue("Design tool");
  await userEvent.setup().click(dialog.getByRole("button", { name: "Cancel" }));
  expect(fake.navigate).toHaveBeenCalledWith({
    search: { q: "design", app: undefined },
    replace: true,
    resetScroll: false,
  });
});
