import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils({
    agents: {
      list: () =>
        Promise.resolve({
          agents: [{ id: "a1", name: "Release Lead", scopeId: "s1" }],
        }),
    },
    scopes: {
      list: () =>
        Promise.resolve({ scopes: [{ id: "s1", name: "Engineering" }] }),
    },
  } as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const { AccessList } = await import("./AccessList");
const { AccessSummary } = await import("./AccessSummary");

const scopeGrant = (index: number) => ({
  id: `scope-${String(index)}`,
  recipient: {
    kind: "scope" as const,
    id: `s${String(index)}`,
    name: `Scope ${String(index).padStart(2, "0")}`,
  },
  agentCount: 1,
  grantedBy: null,
  grantedAt: new Date(),
});
const agentGrant = {
  id: "agent-1",
  recipient: { kind: "agent" as const, id: "a1", name: "Release Lead" },
  agentCount: null,
  grantedBy: null,
  grantedAt: new Date(),
};

describe("AccessSummary", () => {
  it("shows one scope and counts the rest on one line", () => {
    render(
      <ComponentTestingProvider>
        <AccessSummary
          agentLabel={() => "Release Lead @ Engineering"}
          grants={[
            ...Array.from({ length: 6 }, (_, i) => scopeGrant(i)),
            agentGrant,
          ]}
          scopes={[]}
        />
      </ComponentTestingProvider>,
    );
    expect(screen.getByText("Scope 00")).toBeVisible();
    expect(screen.queryByText("Scope 01")).toBeNull();
    expect(screen.getByText("+6 more")).toBeVisible();
  });

  it("counts agents when every scope fits", () => {
    render(
      <ComponentTestingProvider>
        <AccessSummary
          agentLabel={() => "Release Lead @ Engineering"}
          grants={[scopeGrant(1), agentGrant]}
          scopes={[]}
        />
      </ComponentTestingProvider>,
    );
    expect(screen.getByText("1 agent")).toBeVisible();
  });
});

describe("AccessList", () => {
  it("searches and pages a long access list", async () => {
    const user = userEvent.setup();
    render(
      <ComponentTestingProvider>
        <QueryClientProvider client={new QueryClient()}>
          <AccessList
            grants={[
              ...Array.from({ length: 24 }, (_, i) => scopeGrant(i)),
              agentGrant,
            ]}
            agents={[]}
            scopes={[]}
            resourceName="npm-token"
            emptyText="Nobody"
            onAdd={vi.fn()}
            onRevoke={vi.fn()}
          />
        </QueryClientProvider>
      </ComponentTestingProvider>,
    );
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem")).toHaveLength(10);
    expect(screen.getByText("1–10 of 25")).toBeVisible();

    await user.type(
      screen.getByRole("searchbox", { name: "Search access" }),
      "engineering",
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByTitle("Release Lead @ Engineering")).toBeVisible();
  });

  it("shows short lists without search or paging", () => {
    render(
      <ComponentTestingProvider>
        <QueryClientProvider client={new QueryClient()}>
          <AccessList
            grants={[scopeGrant(1), agentGrant]}
            agents={[]}
            scopes={[]}
            resourceName="npm-token"
            emptyText="Nobody"
            onAdd={vi.fn()}
            onRevoke={vi.fn()}
          />
        </QueryClientProvider>
      </ComponentTestingProvider>,
    );
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("links a trigger and a webhook to their own pages", () => {
    const grant = (id: string, isWebhook: boolean) => ({
      id,
      recipient: { kind: "trigger" as const, id, name: id },
      isWebhook,
      agentCount: null,
      grantedBy: null,
      grantedAt: new Date(),
    });
    render(
      <ComponentTestingProvider>
        <QueryClientProvider client={new QueryClient()}>
          <AccessList
            grants={[grant("daily", false), grant("alerts", true)]}
            agents={[]}
            scopes={[]}
            resourceName="npm-token"
            emptyText="Nobody"
            onAdd={vi.fn()}
            onRevoke={vi.fn()}
          />
        </QueryClientProvider>
      </ComponentTestingProvider>,
    );
    expect(screen.getByRole("link", { name: "daily" })).toHaveAttribute(
      "href",
      "/triggers/$triggerId",
    );
    expect(screen.getByRole("link", { name: "alerts" })).toHaveAttribute(
      "href",
      "/settings/integrations/webhooks/$triggerId",
    );
  });
});
