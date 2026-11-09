import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import { IntegrationList } from "./IntegrationList";

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const TEAM_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: TEAM_ID,
    parentId: ROOT_ID,
    slug: "team",
    name: "Team",
    defaultAgentId: null,
    createdAt: new Date(),
  },
];

const integration: IntegrationDto = {
  id: "i1",
  scopeId: TEAM_ID,
  kind: "fake",
  kindName: "Fake",
  agent: null,
  credential: { key: "fake-token", scopeId: ROOT_ID, valueSet: true },
  credentialDescription: "Token of the fake service",
  handlers: [
    {
      name: "events",
      type: "webhook",
      purpose: "Events from the fake service",
      triggerId: "t1",
      webhookUrl: "https://app.test/api/webhooks/abc",
      paused: false,
      lastRunAt: null,
      lastRunStatus: null,
    },
  ],
  tools: [{ name: "fake_post", description: "Post a comment." }],
  createdAt: new Date(),
};

describe("IntegrationList", () => {
  it("lists integrations per scope with their credential, handlers and tools", () => {
    render(
      <ComponentTestingProvider>
        <IntegrationList integrations={[integration]} scopes={scopes} />
      </ComponentTestingProvider>,
    );
    const team = screen.getByRole("region", { name: "Team" });
    expect(team).toHaveTextContent("Fake");
    expect(team).toHaveTextContent("Credential fake-token");
    expect(team).toHaveTextContent("https://app.test/api/webhooks/abc");
    expect(team).toHaveTextContent("fake_post");
    expect(screen.queryByRole("region", { name: "Organization" })).toBeNull();
  });

  it("says when there are none", () => {
    render(
      <ComponentTestingProvider>
        <IntegrationList integrations={[]} scopes={scopes} />
      </ComponentTestingProvider>,
    );
    expect(screen.getByText("No integrations yet.")).toBeInTheDocument();
  });
});
