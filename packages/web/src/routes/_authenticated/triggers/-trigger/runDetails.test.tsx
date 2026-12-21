import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

const fake = vi.hoisted(() => ({
  client: { agents: { list: vi.fn() }, scopes: { list: vi.fn() } },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: import("react").ReactNode }) => (
    <a href="/agents/test">{children}</a>
  ),
}));

const { RunDetails } = await import("./RunDetails");

describe("RunDetails", () => {
  it("names the agents a run sent to, without their addresses", async () => {
    fake.client.scopes.list.mockResolvedValue({
      scopes: [{ id: "web", name: "Web" }],
    });
    fake.client.agents.list.mockResolvedValue({
      agents: [
        {
          id: "9a058e00-8b86-4011-b42d-00c04fc964ff",
          address: "9a058e",
          name: "Manager",
          scopeId: "web",
          archivedAt: new Date(0),
        },
      ],
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ComponentTestingProvider>
          <RunDetails
            messages={[{ to: "9a058e", text: "nightly build failed" }]}
            newState={null}
            error={null}
            log={[
              { type: "dropped", to: "9a058e", reason: "archived" },
              { type: "dropped", to: "abc123", reason: "not found" },
              { type: "secret left out", key: "deploy-token" },
            ]}
          />
        </ComponentTestingProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findAllByRole("link", { name: /Manager\s*@\s*Web/ }),
    ).toHaveLength(2);
    expect(screen.getByText(/the agent is archived/).textContent).toMatch(
      /Dropped the message to Manager.*Web: the agent is archived/,
    );
    expect(screen.getByText(/the agent does not exist/)).toHaveTextContent(
      "Dropped the message to abc123: the agent does not exist.",
    );
    expect(
      screen.getByText("deploy-token left out: no longer granted"),
    ).toBeVisible();
    expect(screen.queryByText(/9a058e|@\w/)).toBeNull();
  });
});
