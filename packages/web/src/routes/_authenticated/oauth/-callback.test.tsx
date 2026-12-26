import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: { oauth: { completeLink: vi.fn() } },
  navigate: vi.fn(),
}));
vi.mock("@/lib/authClient", () => ({
  authClient: { useSession: () => ({ data: { user: { id: "u1" } } }) },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => ({ state: "state-example", code: "code-example" }),
    useNavigate: () => fake.navigate,
  }),
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
const { Route } = await import("./callback");
const { takeIdentityLinkResult } =
  await import("../settings/-people/identityLinkResult");

beforeEach(() => {
  fake.navigate.mockReset().mockResolvedValue(undefined);
  fake.client.oauth.completeLink.mockReset();
  takeIdentityLinkResult();
});

function show() {
  const Page = Route.options.component;
  if (Page === undefined) throw new Error("Missing route component");
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentTestingProvider>
        <Page />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

it("returns to People after an account sign-in", async () => {
  fake.client.oauth.completeLink.mockResolvedValue({ identityKind: "github" });
  show();
  await waitFor(() => {
    expect(fake.navigate).toHaveBeenCalledWith({
      to: "/settings/people/$personId",
      params: { personId: "u1" },
      replace: true,
    });
  });
  expect(takeIdentityLinkResult()).toEqual({ kind: "github" });
});

it("returns to People with the reason when an account sign-in fails", async () => {
  fake.client.oauth.completeLink.mockRejectedValue(
    new ORPCError("LINK_FAILED", {
      defined: true,
      data: { message: "The sign-in was cancelled.", identityKind: "github" },
    }),
  );
  show();
  await waitFor(() => {
    expect(fake.navigate).toHaveBeenCalledWith({
      to: "/settings/people/$personId",
      params: { personId: "u1" },
      replace: true,
    });
  });
  expect(takeIdentityLinkResult()).toEqual({
    kind: "github",
    error: "The sign-in was cancelled.",
  });
});

it("offers both starting pages when the failed sign-in is unknown", async () => {
  fake.client.oauth.completeLink.mockRejectedValue(
    new ORPCError("LINK_FAILED", {
      defined: true,
      data: {
        reason: "state",
        message: "This sign-in link expired.",
        integrationId: null,
      },
    }),
  );
  show();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This sign-in link expired.",
  );
  expect(screen.getByRole("link", { name: "Back to People" })).toHaveAttribute(
    "href",
    "/settings/people",
  );
  expect(
    screen.getByRole("link", { name: "Back to integrations" }),
  ).toHaveAttribute("href", "/settings/integrations");
});

it("offers only Integrations when a new connection is cancelled", async () => {
  fake.client.oauth.completeLink.mockRejectedValue(
    new ORPCError("LINK_FAILED", {
      defined: true,
      data: {
        reason: "denied",
        message: "The sign-in was cancelled.",
        integrationId: null,
      },
    }),
  );
  show();
  expect(
    await screen.findByRole("link", { name: "Back to integrations" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Back to People" }),
  ).not.toBeInTheDocument();
});

it("returns to the connection after linking its account", async () => {
  fake.client.oauth.completeLink.mockResolvedValue({
    integrationId: "connection-example",
  });
  show();
  await waitFor(() => {
    expect(fake.navigate).toHaveBeenCalledWith({
      to: "/settings/integrations/$integrationId",
      params: { integrationId: "connection-example" },
      replace: true,
    });
  });
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
