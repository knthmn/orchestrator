import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { AgentDto } from "@/definitions/agent.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";
import type { TriggerDto } from "@/definitions/trigger.defn";
import { POOL_IDS } from "@/testModelPools";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: ReactNode;
    to: string;
    params: Record<string, string>;
  }) => (
    <a
      href={Object.entries(params).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
    >
      {children}
    </a>
  ),
}));

const { SecretUsageSummary } = await import("./SecretUsageSummary");
const scope: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000001",
  parentId: null,
  slug: "organization",
  name: "Organization",
  color: "gray",
  instructions: "",
  defaultAgentId: null,
  createdAt: new Date(),
};
const agents: AgentDto[] = Array.from({ length: 21 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
  address: (index + 1).toString(16).padStart(6, "0"),
  name: `Recipient ${String(index + 1).padStart(2, "0")}`,
  role: "Review",
  kind: "review",
  tags: [],
  createdByAgentId: null,
  instructions: "",
  poolId: POOL_IDS.medium,
  viewLevel: "team",
  scopeId: scope.id,
  managesScope: false,
  archivedAt: null,
  createdAt: new Date(),
}));
const trigger: TriggerDto = {
  id: "00000000-0000-4000-8000-000000000099",
  scopeId: scope.id,
  name: "nightly-audit",
  kind: "schedule",
  schedule: { type: "cron", cron: "0 9 * * *", timeZone: "UTC" },
  webhook: null,
  targets: [],
  message: "Run the daily audit",
  handler: null,
  allowedHosts: [],
  secretKeys: ["github"],
  state: null,
  paused: false,
  failing: false,
  done: false,
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: null,
  lastRunError: null,
  createdBy: { type: "user", userId: "synthetic-admin", name: "Admin" },
  createdAt: new Date(),
};
const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000088",
  scopeId: scope.id,
  key: "github",
  description: "Repository access",
  includeChildScopes: true,
  reachChangedAt: null,
  reachChangedBy: null,
  valueSetAt: null,
  agentIds: agents.map((agent) => agent.id),
  grants: [],
  triggerNames: [trigger.name],
  createdAt: new Date(),
};

it("pages and searches all usage while preserving agent and trigger destinations", async () => {
  const user = userEvent.setup();
  render(
    <ComponentTestingProvider>
      <SecretUsageSummary
        secret={secret}
        agents={agents}
        triggers={[trigger]}
        scopes={[scope]}
      />
    </ComponentTestingProvider>,
  );
  await user.click(screen.getByRole("button", { name: /^Used by/ }));
  const list = screen.getByRole("dialog", { name: /^Usage of github/ });
  expect(
    within(list).getAllByRole("link", { name: /^Recipient/ }),
  ).toHaveLength(20);

  expect(
    screen.queryByRole("link", { name: "Recipient 21" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Next page" }));
  expect(screen.getByRole("link", { name: "Recipient 21" })).toHaveAttribute(
    "href",
    `/agents/${agents[20]?.id ?? ""}`,
  );
  await user.type(within(list).getByRole("searchbox"), "Recipient 02");
  expect(
    within(list).getAllByRole("link", { name: /^Recipient/ }),
  ).toHaveLength(1);
  expect(screen.getByRole("link", { name: "Recipient 02" })).toHaveAttribute(
    "href",
    `/agents/${agents[1]?.id ?? ""}`,
  );
  await user.clear(within(list).getByRole("searchbox"));
  await user.type(within(list).getByRole("searchbox"), "nightly");
  expect(screen.getByRole("link", { name: "nightly-audit" })).toHaveAttribute(
    "href",
    `/triggers/${trigger.id}`,
  );
  await user.clear(within(list).getByRole("searchbox"));
  await user.type(within(list).getByRole("searchbox"), "unmatched");
  expect(within(list).getByText(/No matching/)).toBeInTheDocument();
});

it("opens usage without expanding recipient names in the secret summary", async () => {
  const user = userEvent.setup();
  render(
    <ComponentTestingProvider>
      <SecretUsageSummary
        secret={secret}
        agents={agents}
        triggers={[trigger]}
        scopes={[scope]}
      />
    </ComponentTestingProvider>,
  );
  expect(
    screen.queryByRole("link", { name: "Recipient 01" }),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /^Used by/ }));
  expect(
    screen.getByRole("dialog", { name: /^Usage of github/ }),
  ).toBeInTheDocument();
  await user.click(screen.getByText("Close", { selector: "button" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
