import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type {
  ExternalIdentityDto,
  IntegrationDto,
} from "@/definitions/integration.defn";

mockElementSize();
const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      recentAccounts: vi.fn(),
      identities: vi.fn(),
      addIdentity: vi.fn(),
      removeIdentity: vi.fn(),
    },
    oauth: { identityApps: vi.fn(), startIdentityLink: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
const { PeopleList } = await import("./PeopleList");
const integration = {
  id: "00000000-0000-4000-8000-000000000001",
  kind: "github",
  kindName: "GitHub",
  name: "Release",
} as IntegrationDto;
afterEach(cleanup);

beforeEach(() => {
  for (const mock of Object.values(fake.client.integrations)) mock.mockReset();
  for (const mock of Object.values(fake.client.oauth)) mock.mockReset();
  fake.client.oauth.identityApps.mockResolvedValue({});
  fake.client.integrations.recentAccounts.mockResolvedValue({
    accounts: [{ id: "123", handle: "ann", label: "Ann" }],
    windowDays: 30,
    messageLimit: 500,
  });
  fake.client.integrations.addIdentity.mockResolvedValue({});
});
function show(
  props: Partial<Parameters<typeof PeopleList>[0]> = {},
): QueryClient {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <PeopleList integrations={[integration]} identities={[]} {...props} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

const identity = (
  fields: Partial<ExternalIdentityDto>,
): ExternalIdentityDto => ({
  kind: "github",
  externalUserId: "1",
  handle: null,
  source: "manual",
  email: null,
  user: { id: "u1", name: "Ann Lee", email: "ann@example.test" },
  ...fields,
});

it("shows an unnamed person's email once alongside the link method", () => {
  show({
    identities: [
      identity({
        source: "email",
        email: "ann@example.test",
        user: { id: "u1", name: "  ", email: "ann@example.test" },
      }),
      identity({
        externalUserId: "2",
        user: { id: "u2", name: "", email: "bob@example.test" },
      }),
    ],
  });
  expect(screen.getByText("ann@example.test")).toBeVisible();
  expect(screen.getByText("Matched by email")).toBeVisible();
  expect(screen.getByText("bob@example.test, linked by ID")).toBeVisible();
});

it("does not repeat an email used as a manual account ID", () => {
  show({
    identities: [
      identity({
        externalUserId: "ann@example.test",
        user: { id: "u1", name: "", email: "ann@example.test" },
      }),
    ],
  });
  expect(screen.getByText("Linked by ID")).toBeVisible();
  expect(screen.getAllByText(/ann@example.test/)).toHaveLength(1);
});

it("shows how each account was linked", () => {
  show({
    identities: [
      identity({ externalUserId: "1", handle: "ann", source: "signin" }),
      identity({
        externalUserId: "2",
        source: "email",
        email: "bob@example.test",
        user: { id: "u2", name: "Bob Ortiz", email: "bob@example.test" },
      }),
      identity({
        externalUserId: "3",
        user: { id: "u3", name: "Cara Ng", email: "cara@example.test" },
      }),
    ],
  });
  expect(screen.getByText("Ann Lee, signed in")).toBeVisible();
  expect(screen.getByText("bob@example.test")).toBeVisible();
  expect(screen.getByText("Bob Ortiz, matched by email")).toBeVisible();
  expect(screen.getByText("Cara Ng, linked by ID")).toBeVisible();
  expect(screen.getByTitle("3")).toHaveTextContent("3");
});

it("links an account by signing in when the kind has a sign-in app", async () => {
  const user = userEvent.setup();
  fake.client.oauth.identityApps.mockResolvedValue({
    github: "00000000-0000-4000-8000-000000000009",
  });
  fake.client.oauth.startIdentityLink.mockReturnValue(new Promise(() => {}));
  show();
  await user.click(
    await screen.findByRole("button", { name: "Link with GitHub" }),
  );
  await waitFor(() => {
    expect(fake.client.oauth.startIdentityLink.mock.calls[0]?.[0]).toEqual({
      kind: "github",
    });
  });
});

it("shows why a sign-in did not link the account", async () => {
  fake.client.oauth.identityApps.mockResolvedValue({
    github: "00000000-0000-4000-8000-000000000009",
  });
  show({
    identityLink: {
      kind: "github",
      error:
        "octo-ann is already linked to Bob Ortiz. Remove it under People to link it to you.",
    },
  });
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "octo-ann is already linked to Bob Ortiz. Remove it under People to link it to you.",
  );
});

it("confirms a finished sign-in", async () => {
  fake.client.oauth.identityApps.mockResolvedValue({
    github: "00000000-0000-4000-8000-000000000009",
  });
  show({ identityLink: { kind: "github" } });
  expect(
    await screen.findByText("Your GitHub account is linked."),
  ).toBeVisible();
  fake.client.oauth.startIdentityLink.mockReturnValue(new Promise(() => {}));
  await userEvent
    .setup()
    .click(screen.getByRole("button", { name: "Link with GitHub" }));
  expect(screen.queryByText("Your GitHub account is linked.")).toBeNull();
});

it("offers a retry when the sign-in options fail and still shows a link error", async () => {
  const user = userEvent.setup();
  fake.client.oauth.identityApps.mockRejectedValueOnce(new Error("down"));
  show({
    identityLink: {
      kind: "github",
      error:
        "octo-ann is already linked to Bob Ortiz. Remove it under People to link it to you.",
    },
  });
  expect(
    await screen.findByText("Sign-in options could not load."),
  ).toBeVisible();
  expect(
    screen.getByText(
      "octo-ann is already linked to Bob Ortiz. Remove it under People to link it to you.",
    ),
  ).toBeVisible();
  fake.client.oauth.identityApps.mockResolvedValue({
    github: "00000000-0000-4000-8000-000000000009",
  });
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(
    await screen.findByRole("button", { name: "Link with GitHub" }),
  ).toBeVisible();
});

it("offers no sign-in without a sign-in app", async () => {
  show();
  await waitFor(() => {
    expect(fake.client.oauth.identityApps).toHaveBeenCalled();
  });
  expect(screen.queryByRole("button", { name: /Link with/ })).toBeNull();
});

it("links a recent sender without asking for an account ID", async () => {
  const user = userEvent.setup();
  show();
  await user.click(screen.getByRole("button", { name: "Link by account ID" }));
  await waitFor(() => {
    expect(fake.client.integrations.recentAccounts).toHaveBeenCalled();
  });
  await chooseOption(
    user,
    screen.getByRole("combobox", { name: "Recent accounts" }),
    "Ann, 123",
  );
  await user.click(screen.getByRole("button", { name: "Add as me" }));
  await waitFor(() => {
    expect(fake.client.integrations.addIdentity.mock.calls[0]?.[0]).toEqual({
      kind: "github",
      externalUserId: "123",
      handle: "ann",
    });
  });
  expect(screen.getByText(/Rejected or missing messages/)).toBeVisible();
});

it("keeps manual linking available when recent accounts fail to load", async () => {
  const user = userEvent.setup();
  fake.client.integrations.recentAccounts.mockRejectedValue(
    new Error("offline"),
  );
  show();
  await user.click(screen.getByRole("button", { name: "Link by account ID" }));
  expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Enter account ID" }));
  await user.type(screen.getByLabelText("Account ID"), "456");
  await user.click(screen.getByRole("button", { name: "Add as me" }));
  await waitFor(() => {
    expect(fake.client.integrations.addIdentity.mock.calls[0]?.[0]).toEqual({
      kind: "github",
      externalUserId: "456",
    });
  });
});

it("does not suggest accounts from OAuth integrations", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentTestingProvider>
        <PeopleList
          integrations={[{ ...integration, kind: "oauth" }]}
          identities={[]}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("button", { name: /Link by/ })).toBeNull();
  expect(fake.client.integrations.recentAccounts).not.toHaveBeenCalled();
});

it("retains cached account choices and a focused manual draft after a refresh failure", async () => {
  const user = userEvent.setup();
  const queryClient = show();
  await user.click(screen.getByRole("button", { name: "Link by account ID" }));
  await chooseOption(
    user,
    screen.getByRole("combobox", { name: "Recent accounts" }),
    "Ann, 123",
  );
  fake.client.integrations.recentAccounts.mockRejectedValue(
    new Error("offline"),
  );
  const picker = screen.getByRole("combobox", { name: "Recent accounts" });
  picker.focus();
  await act(async () => {
    await queryClient.refetchQueries();
  });
  expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
  expect(picker).toHaveFocus();
  expect(picker).toHaveTextContent("Ann");
  await user.click(screen.getByRole("button", { name: "Enter account ID" }));
  const draft = screen.getByLabelText("Account ID");
  await user.type(draft, "456");
  await act(async () => {
    await queryClient.refetchQueries();
  });
  expect(draft).toHaveValue("456");
  expect(draft).toHaveFocus();
});
