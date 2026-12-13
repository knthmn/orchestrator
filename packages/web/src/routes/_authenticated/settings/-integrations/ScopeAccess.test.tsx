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

import { scopeLineageReader } from "./commandGrantSources";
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
    unmount: view.unmount,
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
  it("shows inherited access and presents subtree impact before adding a direct grant", async () => {
    const user = userEvent.setup();
    mount({ ...project, commandScopeIds: [] }, integrations);
    const edit = await screen.findByRole("button", {
      name: "Add direct grant for Docs",
    });
    const row = edit.closest("li");
    expect(row).toHaveTextContent("Native tools inherited from Platform");
    expect(row).toHaveTextContent("Builder uses an agent-specific connection.");
    expect(row).toHaveTextContent("Not granted");
    expect(
      screen.queryByRole("button", { name: "Add direct grant for Build" }),
    ).not.toBeInTheDocument();
    await user.click(edit);
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      dialog.getByText(
        /this scope and its descendants that use this connection/,
      ),
    ).toBeVisible();
    const warning = dialog.getByText(/gh and Git share access/);
    expect(warning).toBeVisible();
    expect(warning).toHaveTextContent(
      "all repositories and GitHub permissions available to this connection",
    );
    expect(warning).toHaveTextContent(
      "short-lived token for the selected repository",
    );
    expect(warning).not.toHaveTextContent("personal access token");
    expect(warning).toHaveTextContent(
      "A process can still copy the token even when its output is redacted.",
    );
    expect(fake.integrations.update).not.toHaveBeenCalled();
    await user.click(
      dialog.getByRole("button", { name: "Grant direct access" }),
    );
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: [],
        commandScopeIds: ["Docs"],
      });
    });
  });
  it("warns that a GitHub personal access token keeps its permissions", async () => {
    const user = userEvent.setup();
    mount({ ...project, authMode: "token", commandScopeIds: [] }, integrations);
    await user.click(
      await screen.findByRole("button", { name: "Add direct grant for Docs" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(
      "The personal access token keeps its full permissions.",
    );
    expect(dialog).not.toHaveTextContent("short-lived token");
    expect(dialog).toHaveTextContent(
      "copy the token even when its output is redacted",
    );
  });
  it("shows an agent override only in the current scope of its agent", async () => {
    mount({ ...agentOnly, commandScopeIds: ["Platform"] }, integrations);
    const agentRow = (
      await screen.findByRole("link", { name: "Docs" })
    ).closest("li");
    expect(
      screen.queryByRole("button", { name: "Revoke direct grant for Docs" }),
    ).not.toBeInTheDocument();
    expect(agentRow).toHaveTextContent("Native tools only for Builder");
    expect(agentRow).toHaveTextContent("Inherited from Platform");
    expect(
      screen
        .getByRole("button", { name: "Revoke direct grant for Platform" })
        .closest("li"),
    ).toHaveTextContent("Direct grant for descendants");
    expect(
      screen.queryByRole("button", { name: "Add direct grant for Root" }),
    ).not.toBeInTheDocument();
  });
  it("ignores an agent override after its agent moves outside the owner subtree", async () => {
    fake.agents.list.mockResolvedValue({
      agents: [{ id: "agent", scopeId: "Design", archivedAt: null }],
    });
    const stale = { ...agentOnly, commandScopeIds: ["Platform"] };
    const fallback = {
      ...project,
      scopeId: "Root",
      id: "fallback",
      commandScopeIds: ["Root"],
    };
    const first = mount(stale, [fallback, stale]);
    expect(
      (
        await screen.findByRole("button", {
          name: "Revoke direct grant for Platform",
        })
      ).closest("li"),
    ).toHaveTextContent("Inactive grant");
    expect(
      screen.queryByRole("link", { name: "Design" }),
    ).not.toBeInTheDocument();
    first.unmount();
    mount(fallback, [fallback, stale]);
    const row = (await screen.findByRole("link", { name: "Design" })).closest(
      "li",
    );
    expect(row).toHaveTextContent("Native tools inherited from Root");
    expect(row).toHaveTextContent("Inherited from Root");
    expect(row).not.toHaveTextContent("agent-specific");
  });
  it("shows both grant sources and preserves the ancestor when revoking the direct grant", async () => {
    const user = userEvent.setup();
    const both = { ...project, commandScopeIds: ["Platform", "Docs"] };
    const { refresh } = mount(both, [both]);
    const button = screen.getByRole("button", {
      name: "Revoke direct grant for Docs",
    });
    expect(button.closest("li")).toHaveTextContent("Granted directly");
    expect(button.closest("li")).toHaveTextContent("Inherited from Platform");
    await user.click(button);
    expect(screen.getByText(/Access from other grants remains/)).toBeVisible();
    expect(
      screen.queryByText(/gh and Git share access/),
    ).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Revoke direct grant" }),
    );
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: ["Platform", "Docs"],
        commandScopeIds: ["Platform"],
      });
    });
    refresh(project);
    const inherited = screen.getByRole("link", { name: "Docs" }).closest("li");
    expect(inherited).not.toHaveTextContent("Granted directly");
    expect(inherited).toHaveTextContent("Inherited from Platform");
    expect(
      screen.queryByRole("button", { name: "Revoke direct grant for Docs" }),
    ).not.toBeInTheDocument();
  });
  it("adds a child grant under an existing parent grant, then revokes the parent without changing the child", async () => {
    const user = userEvent.setup();
    const { refresh } = mount(project, [project]);
    const child = screen.getByRole("button", {
      name: "Add direct grant for Docs",
    });
    expect(child.closest("li")).toHaveTextContent("Inherited from Platform");
    await user.click(child);
    const grant = within(screen.getByRole("dialog"));
    expect(grant.getByText(/direct grant remains/)).toBeVisible();
    await user.click(
      grant.getByRole("button", { name: "Grant direct access" }),
    );
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: ["Platform"],
        commandScopeIds: ["Platform", "Docs"],
      });
    });
    refresh({ ...project, commandScopeIds: ["Platform", "Docs"] });
    const both = screen
      .getByRole("button", { name: "Revoke direct grant for Docs" })
      .closest("li");
    expect(both).toHaveTextContent("Granted directly");
    expect(both).toHaveTextContent("Inherited from Platform");
    await user.click(
      screen.getByRole("button", { name: "Revoke direct grant for Platform" }),
    );
    const revoke = within(
      screen.getByRole("alertdialog", {
        name: "Revoke the Release engineering grant at Platform?",
      }),
    );
    expect(revoke.getByText(/Access from other grants remains/)).toBeVisible();
    await user.click(
      revoke.getByRole("button", { name: "Revoke direct grant" }),
    );
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[1]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: ["Platform", "Docs"],
        commandScopeIds: ["Docs"],
      });
    });
    refresh({ ...project, commandScopeIds: ["Docs"] });
    const remaining = screen
      .getByRole("button", { name: "Revoke direct grant for Docs" })
      .closest("li");
    expect(remaining).toHaveTextContent("Granted directly");
    expect(remaining).not.toHaveTextContent("Inherited from Platform");
  });
  it("stops lineage traversal at cycles and missing scopes", () => {
    const lineage = scopeLineageReader([
      { id: "a", parentId: "b" },
      { id: "b", parentId: "a" },
      { id: "c", parentId: "missing" },
    ]);
    expect(lineage("a")).toEqual(["a", "b"]);
    expect(lineage("c")).toEqual(["c"]);
    expect(lineage("missing")).toEqual([]);
  });
  it("does not inherit another connection's grant, even for the same provider", () => {
    mount(build, [build, project]);
    expect(
      screen
        .getByRole("button", { name: "Add direct grant for Deploy" })
        .closest("li"),
    ).toHaveTextContent("Not granted");
  });
  it("can revoke a stored grant that a nearer connection has made inactive", async () => {
    const user = userEvent.setup();
    const stale = { ...project, commandScopeIds: ["Build", "Platform"] };
    mount(stale, [stale, build]);
    const edit = screen.getByRole("button", {
      name: "Revoke direct grant for Build",
    });
    expect(edit.closest("li")).toHaveTextContent("Inactive grant");
    await user.click(edit);
    expect(
      screen.getByText(/this scope and its descendants using this connection/),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Revoke direct grant" }),
    );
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
    const { refresh, queryClient } = mount(
      { ...project, commandScopeIds: ["Build"] },
      [project],
    );
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const open = () =>
      user.click(
        screen.getByRole("button", { name: "Add direct grant for Docs" }),
      );
    await open();
    refresh({ ...project, commandScopeIds: [] });
    fake.integrations.update.mockRejectedValueOnce(
      new ORPCError("INTEGRATION_CHANGED", { defined: true, status: 409 }),
    );
    await user.click(
      screen.getByRole("button", { name: "Grant direct access" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Access changed",
    );
    expect(invalidate).toHaveBeenCalled();
    expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
      integrationId: "parent",
      expectedCommandScopeIds: ["Build"],
      commandScopeIds: ["Build", "Docs"],
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await open();
    await user.click(
      screen.getByRole("button", { name: "Grant direct access" }),
    );
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[1]?.[0]).toEqual({
        integrationId: "parent",
        expectedCommandScopeIds: [],
        commandScopeIds: ["Docs"],
      });
    });
  });
});
