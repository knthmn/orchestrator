import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import { effectiveConnectionScopes } from "./effectiveConnectionScopes";

const fake = vi.hoisted(() => ({
  agents: { list: vi.fn() },
  integrations: { list: vi.fn(), update: vi.fn() },
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils(fake as never),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { scope?: string; agentId?: string };
  }) => <a href={params.scope ?? params.agentId}>{children}</a>,
}));
const { ScopeAccess } = await import("./ScopeAccess");

const scope = (id: string, parentId: string | null): ScopeDto => ({
  id,
  slug: id,
  name: id,
  color: "gray",
  instructions: "",
  defaultAgentId: null,
  createdAt: new Date(),
  parentId,
});
const scopes = [
  scope("Build", "Platform"),
  scope("Root", null),
  scope("Platform", "Root"),
  scope("Deploy", "Build"),
  scope("Design", "Root"),
  scope("Docs", "Platform"),
];
const project: IntegrationDto = {
  id: "parent",
  name: "Release engineering",
  scopeId: "Platform",
  kind: "github",
  kindName: "GitHub",
  agent: null,
  authMode: "github_app",
  commandScopeIds: ["Platform"],
  credential: { valueSet: true },
  credentialDescription: "",
  signingSecret: null,
  signingSecretDescription: null,
  signingSecretIgnoredAt: null,
  allowUnknownSenders: false,
  configFields: [],
  configRevision: "r",
  hasConfigChanges: false,
  scopeObjects: [],
  handlers: [],
  tools: [],
  createdAt: new Date(),
};
const build = {
  ...project,
  id: "child",
  scopeId: "Build",
  commandScopeIds: [],
};
const agentOnly = {
  ...project,
  id: "special",
  agent: { id: "agent", name: "Builder" },
  commandScopeIds: [],
};
const integrations = [build, project, agentOnly];
function mount(integration: IntegrationDto, rows: IntegrationDto[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const body = (connection: IntegrationDto) => (
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ScopeAccess
          integration={connection}
          scopes={scopes}
          integrations={rows.map((row) =>
            row.id === connection.id ? connection : row,
          )}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>
  );
  const view = render(body(integration));
  return {
    refresh: (connection: IntegrationDto) => {
      view.rerender(body(connection));
    },
    queryClient,
  };
}
beforeEach(() => {
  fake.agents.list.mockReset().mockResolvedValue({
    agents: [{ id: "agent", scopeId: "Docs", archivedAt: null }],
  });
  fake.integrations.update.mockReset().mockResolvedValue(undefined);
});

describe("Scope access", () => {
  it("includes descendants until a nearer same-kind scope connection wins, ignoring agent and other-provider overrides", () => {
    expect(
      effectiveConnectionScopes(
        project,
        [
          ...integrations,
          { ...build, id: "notion", kind: "notion", scopeId: "Docs" },
        ],
        scopes,
      ).map((row) => row.id),
    ).toEqual(["Platform", "Docs"]);
    expect(
      effectiveConnectionScopes(build, integrations, scopes).map(
        (row) => row.id,
      ),
    ).toEqual(["Build", "Deploy"]);
    expect(effectiveConnectionScopes(agentOnly, integrations, scopes)).toEqual(
      [],
    );
  });
  it("keeps grants exact and presents the token risk before saving a child scope", async () => {
    const user = userEvent.setup();
    mount(project, integrations);
    const edit = await screen.findByRole("button", {
      name: "Edit command access for Docs",
    });
    const row = edit.closest("li");
    expect(row).toHaveTextContent("Native tools inherited from Platform");
    expect(row).toHaveTextContent("Builder uses an agent-specific connection.");
    expect(row).toHaveTextContent("Not granted");
    expect(
      screen.queryByRole("button", { name: "Edit command access for Build" }),
    ).not.toBeInTheDocument();
    await user.click(edit);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("checkbox")).not.toBeChecked();
    expect(
      dialog.getByText(/A command can copy it or print it into the transcript/),
    ).toBeVisible();
    await user.click(dialog.getByRole("checkbox"));
    expect(fake.integrations.update).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("button", { name: "Save access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: ["Platform"],
        commandScopeIds: ["Platform", "Docs"],
      });
    });
  });
  it("shows an agent override only in the current scope of its agent", async () => {
    mount(agentOnly, integrations);
    expect(
      await screen.findByRole("button", {
        name: "Edit command access for Docs",
      }),
    ).toBeVisible();
    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Native tools only for Builder",
    );
    expect(
      screen.queryByRole("button", {
        name: "Edit command access for Platform",
      }),
    ).not.toBeInTheDocument();
  });
  it("can revoke a stored grant that a nearer connection has made inactive", async () => {
    const user = userEvent.setup();
    const stale = { ...project, commandScopeIds: ["Build", "Platform"] };
    mount(stale, [stale, build]);
    const edit = screen.getByRole("button", {
      name: "Edit command access for Build",
    });
    expect(edit.closest("li")).toHaveTextContent("Inactive grant");
    await user.click(edit);
    const checkbox = screen.getByRole("checkbox");
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    await user.click(screen.getByRole("button", { name: "Save access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: ["Build", "Platform"],
        commandScopeIds: ["Platform"],
      });
    });
  });
  it("cannot silently restore a concurrent revocation and requires reopening after a conflict", async () => {
    const user = userEvent.setup();
    const { refresh, queryClient } = mount(project, [project]);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const open = () =>
      user.click(
        screen.getByRole("button", { name: "Edit command access for Docs" }),
      );
    await open();
    await user.click(screen.getByRole("checkbox"));
    refresh({ ...project, commandScopeIds: [] });
    fake.integrations.update.mockRejectedValueOnce(
      new ORPCError("INTEGRATION_CHANGED", { defined: true, status: 409 }),
    );
    await user.click(screen.getByRole("button", { name: "Save access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Access changed",
    );
    expect(invalidate).toHaveBeenCalled();
    expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
      integrationId: "parent",
      expectedCommandScopeIds: ["Platform"],
      commandScopeIds: ["Platform", "Docs"],
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await open();
    await user.click(screen.getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Save access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[1]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: [],
        commandScopeIds: ["Docs"],
      });
    });
  });
});
