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
import type { IntegrationDto } from "@/definitions/integration.defn";

mockElementSize();
const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      recentAccounts: vi.fn(),
      identities: vi.fn(),
      addIdentity: vi.fn(),
      removeIdentity: vi.fn(),
    },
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
  agent: null,
  scopeId: "root",
} as IntegrationDto;
afterEach(cleanup);

beforeEach(() => {
  for (const mock of Object.values(fake.client.integrations)) mock.mockReset();
  fake.client.integrations.recentAccounts.mockResolvedValue({
    accounts: [{ id: "123", handle: "ann", label: "Ann" }],
    windowDays: 30,
    messageLimit: 500,
  });
  fake.client.integrations.addIdentity.mockResolvedValue({});
});
function show() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <PeopleList integrations={[integration]} identities={[]} />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

it("links a recent sender without asking for an account ID", async () => {
  const user = userEvent.setup();
  show();
  await user.click(
    screen.getByRole("button", { name: "Link a GitHub account" }),
  );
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
  await user.click(
    screen.getByRole("button", { name: "Link a GitHub account" }),
  );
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

it("does not suggest accounts from agent-only integrations", () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentTestingProvider>
        <PeopleList
          integrations={[
            { ...integration, agent: { id: "agent-1", name: "Example agent" } },
          ]}
          identities={[]}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  expect(screen.queryByRole("button", { name: /Link a/ })).toBeNull();
  expect(fake.client.integrations.recentAccounts).not.toHaveBeenCalled();
});

it("retains cached account choices and a focused manual draft after a refresh failure", async () => {
  const user = userEvent.setup();
  const queryClient = show();
  await user.click(
    screen.getByRole("button", { name: "Link a GitHub account" }),
  );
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
