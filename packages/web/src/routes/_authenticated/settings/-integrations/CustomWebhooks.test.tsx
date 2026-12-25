import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({ client: { triggers: { list: vi.fn() } } }));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params?: { triggerId: string };
  }) => (
    <a href={to.replace("$triggerId", params?.triggerId ?? "")}>{children}</a>
  ),
}));
const { CustomWebhooks } = await import("./CustomWebhooks");

const newClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false } } });
const show = (client = newClient()) =>
  render(
    <QueryClientProvider client={client}>
      <ComponentTestingProvider>
        <CustomWebhooks />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );

it("links each custom webhook to its page and leaves schedules out", async () => {
  fake.client.triggers.list.mockResolvedValue({
    triggers: [
      { id: "1", kind: "webhook", name: "deploys", targets: [{ name: "Ops" }] },
      { id: "2", kind: "schedule", name: "daily", targets: [{ name: "Ops" }] },
    ],
  });
  show();
  expect(await screen.findByRole("link", { name: /deploys/ })).toHaveAttribute(
    "href",
    "/settings/integrations/webhooks/1",
  );
  expect(screen.queryByText("daily")).toBeNull();
});

it("says when the webhooks cannot be loaded", async () => {
  fake.client.triggers.list.mockRejectedValue(new Error("offline"));
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The custom webhooks could not be loaded.",
  );
});

it("shows failing and paused webhooks and keeps them when a refresh fails", async () => {
  fake.client.triggers.list.mockResolvedValueOnce({
    triggers: [
      { id: "1", kind: "webhook", name: "deploys", targets: [], failing: true },
      { id: "2", kind: "webhook", name: "orders", targets: [], paused: true },
    ],
  });
  const client = newClient();
  show(client);
  const deploys = await screen.findByRole("link", { name: /deploys/ });
  expect(within(deploys).getByText("Failing")).toBeVisible();
  expect(
    within(screen.getByRole("link", { name: /orders/ })).getByText("Paused"),
  ).toBeVisible();

  fake.client.triggers.list.mockRejectedValue(new Error("offline"));
  await client.invalidateQueries();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "could not be refreshed",
  );
  expect(screen.getByRole("link", { name: /deploys/ })).toBeVisible();
});

it("offers a new webhook when there are none", async () => {
  fake.client.triggers.list.mockResolvedValue({ triggers: [] });
  show();
  expect(await screen.findByText("No custom webhooks yet.")).toBeVisible();
  expect(screen.getByRole("link", { name: "New webhook" })).toHaveAttribute(
    "href",
    "/settings/integrations/webhooks/new",
  );
});
