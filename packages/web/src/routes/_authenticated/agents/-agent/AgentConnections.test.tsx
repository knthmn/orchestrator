import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";

const fake = vi.hoisted(() => ({
  client: { integrations: { list: vi.fn() } },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  linkOptions: (options: unknown) => options,
  Link: ({
    children,
    params,
    search,
  }: {
    children: ReactNode;
    params: { integrationId: string };
    search: { tab: string };
  }) => <a href={`/${params.integrationId}?tab=${search.tab}`}>{children}</a>,
}));
const { AgentConnections } = await import("./AgentConnections");

const direct = {
  recipient: { kind: "agent", id: "agent", name: "Editor" },
  level: "native",
};
const scope = {
  recipient: { kind: "scope", id: "scope", name: "Docs Site" },
  level: "command",
};

function show(integrations: unknown[]) {
  fake.client.integrations.list.mockResolvedValue({ integrations });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ComponentTestingProvider>
        <AgentConnections
          agent={{ id: "agent", scopeId: "scope" } as AgentDto}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

it("lists connections granted to the agent or its scope and opens their access", async () => {
  show([
    { id: "both", name: "Both", grants: [direct, scope] },
    { id: "direct", name: "Direct", grants: [direct] },
    { id: "scoped", name: "Scoped", grants: [scope] },
    {
      id: "other",
      name: "Other",
      grants: [
        { ...scope, recipient: { ...scope.recipient, id: "elsewhere" } },
      ],
    },
  ]);
  expect(await screen.findByRole("link", { name: "Direct" })).toHaveAttribute(
    "href",
    "/direct?tab=access",
  );
  expect(screen.queryByRole("link", { name: "Other" })).toBeNull();
  const rows = screen.getAllByRole("listitem");
  expect(rows[0]).toHaveTextContent(
    "Native tools and commands. Granted to this agent and through Docs Site.",
  );
  expect(rows[1]).toHaveTextContent("Native tools. Granted to this agent.");
  expect(rows[2]).toHaveTextContent(
    "Native tools and commands. Through Docs Site.",
  );
});

it("shows five of many connections and the rest in a searchable list", async () => {
  show(
    Array.from({ length: 40 }, (_, index) => ({
      id: `c${String(index)}`,
      name: `Connection ${String(index + 1).padStart(2, "0")}`,
      grants: [scope],
    })),
  );
  expect(await screen.findAllByRole("listitem")).toHaveLength(5);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Show all 40" }));
  const dialog = within(await screen.findByRole("dialog"));
  await user.type(dialog.getByRole("searchbox"), "40");
  expect(dialog.getByRole("link", { name: "Connection 40" })).toHaveAttribute(
    "href",
    "/c39?tab=access",
  );
  expect(dialog.getAllByRole("listitem")).toHaveLength(1);
});

it("says when the agent can use none", async () => {
  show([]);
  expect(
    await screen.findByText("This agent can use no connections."),
  ).toBeVisible();
});
