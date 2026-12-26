import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: {
    modelPools: { list: vi.fn() },
    secrets: { list: vi.fn() },
    integrations: { list: vi.fn() },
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
const { SettingsSections } = await import("./SettingsSections");

afterEach(cleanup);

beforeEach(() => {
  fake.client.modelPools.list.mockReset().mockResolvedValue({ pools: [] });
  fake.client.secrets.list
    .mockReset()
    .mockResolvedValue({ secrets: [{ valueSetAt: null }] });
  fake.client.integrations.list.mockReset().mockResolvedValue({
    integrations: [
      { account: null, credential: { valueSet: false }, handlers: [] },
    ],
  });
});

function show() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ComponentTestingProvider>
        <SettingsSections />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

it("exposes missing values from the settings section navigation", async () => {
  show();
  expect(await screen.findByText("No default pool")).toBeVisible();
  expect(screen.getByRole("link", { name: "Tags" })).toHaveAttribute(
    "href",
    "/settings/tags",
  );
  expect(
    within(screen.getByRole("link", { name: /Secrets/ })).getByText(
      "1 needs value",
    ),
  ).toBeVisible();
  expect(
    within(screen.getByRole("link", { name: /Integrations/ })).getByText(
      "1 needs credential",
    ),
  ).toBeVisible();
});

it("lists the sections in order", async () => {
  show();
  const navigation = await screen.findByRole("navigation", {
    name: "Settings sections",
  });
  expect(
    within(navigation)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")),
  ).toEqual([
    "/settings/models",
    "/settings/integrations",
    "/settings/secrets",
    "/settings/people",
    "/settings/administration",
    "/settings/tags",
  ]);
});

it("warns when an account needs to be reconnected", async () => {
  fake.client.integrations.list.mockResolvedValue({
    integrations: [
      { kind: "oauth", account: { reconnectRequiredAt: new Date() } },
    ],
  });
  show();
  expect(await screen.findByText("1 needs reconnect")).toBeVisible();
  expect(screen.queryByText(/needs credential/)).not.toBeInTheDocument();
});

it("warns for an unavailable default pool and keeps normal sections quiet", async () => {
  fake.client.modelPools.list.mockResolvedValue({
    pools: [{ isDefault: true, available: false }],
  });
  fake.client.secrets.list.mockResolvedValue({
    secrets: [{ valueSetAt: new Date() }],
  });
  fake.client.integrations.list.mockResolvedValue({
    integrations: [
      { account: null, credential: { valueSet: true }, handlers: [] },
    ],
  });
  show();
  expect(await screen.findByText("Default pool unavailable")).toBeVisible();
  expect(
    screen.queryByText(/needs value|needs credential/),
  ).not.toBeInTheDocument();
});

it("offers a retry when attention status cannot be loaded", async () => {
  fake.client.modelPools.list.mockRejectedValue(new Error("offline"));
  show();
  expect(await screen.findByText("Pool status unavailable")).toBeVisible();
  expect(
    within(screen.getByRole("alert")).getByRole("button", { name: "Retry" }),
  ).toBeVisible();
});

it("opens the mobile section list from a menu button", async () => {
  const user = userEvent.setup();
  show();
  expect(
    screen.queryByRole("dialog", { name: "Settings" }),
  ).not.toBeInTheDocument();
  expect(await screen.findByText("Settings need attention")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Settings sections" }));
  const sheet = await screen.findByRole("dialog", { name: "Settings" });
  expect(
    within(sheet).getByRole("navigation", { name: "Settings sections" }),
  ).toBeVisible();
  expect(within(sheet).getByRole("link", { name: /Secrets/ })).toBeVisible();
  expect(within(sheet).getByRole("link", { name: "Tags" })).toHaveAttribute(
    "href",
    "/settings/tags",
  );
});
