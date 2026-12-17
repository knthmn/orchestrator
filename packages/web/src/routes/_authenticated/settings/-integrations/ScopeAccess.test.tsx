import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  chooseOption,
  mockElementSize,
} from "@/components/testUtils";
import type { IntegrationDto } from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

import { scopeLineageReader } from "./commandGrantSources";
import { effectiveConnectionScopes } from "./effectiveConnectionScopes";

const fake = vi.hoisted(() => ({
  agents: { list: vi.fn() },
  integrations: { list: vi.fn(), update: vi.fn(), previewAccess: vi.fn() },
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
  includeDescendants: true,
  commandGrants: [{ scopeId: "Platform", includeDescendants: true }],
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
  account: null,
  createdAt: new Date(),
};
const build = {
  ...project,
  id: "child",
  scopeId: "Build",
  commandGrants: [],
};
const agentOnly = {
  ...project,
  id: "special",
  agent: { id: "agent", name: "Builder" },
  commandGrants: [],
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
mockElementSize();
const preview = {
  revision: "review",
  gainedScopeIds: [],
  lostScopeIds: [],
  commandGainedScopeIds: [],
  commandLostScopeIds: [],
  commandRetainedScopeIds: [],
  shadowedScopeIds: [],
  blockedScopeIds: [],
  displacedAccess: [],
  agents: [],
};
beforeEach(() => {
  fake.integrations.previewAccess.mockReset().mockResolvedValue(preview);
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
  it("gives each account connection its own reach without shadowing other connections", () => {
    const account = {
      appId: "00000000-0000-4000-8000-0000000000a1",
      appName: "Fake Provider",
      provider: "generic" as const,
      requestedScopes: [],
      accountLabel: "ann@example.test",
      verified: true,
      revokes: true,
      owner: { id: "ann", name: "Ann" },
      grantedScopes: [],
      missingScopes: [],
      linkedAt: new Date(),
      refreshedAt: null,
      reconnectRequiredAt: null,
      inbound: null,
      pushReady: false,
    };
    const first = { ...project, id: "first", kind: "oauth", account };
    const second = { ...first, id: "second" };
    const nested = { ...first, id: "nested", scopeId: "Build" };
    const rows = [...integrations, first, second, nested];
    for (const connection of [first, second])
      expect(
        effectiveConnectionScopes(connection, rows, scopes).map((s) => s.id),
      ).toEqual(["Platform", "Build", "Deploy", "Docs"]);
    expect(
      effectiveConnectionScopes(project, rows, scopes).map((s) => s.id),
    ).toEqual(["Platform", "Docs"]);
  });
  it("shows only in-reach command sources, native overrides and named agent exceptions", async () => {
    mount(
      {
        ...project,
        commandGrants: [{ scopeId: "Platform", includeDescendants: false }],
      },
      integrations,
    );
    const doc = (
      await screen.findByRole("button", { name: "Add direct grant for Docs" })
    ).closest("li");
    expect(doc).toHaveTextContent("Not granted");
    expect(doc).toHaveTextContent("Native tools inherited from Platform");
    expect(doc).toHaveTextContent("Builder uses an agent-specific connection");
    expect(
      screen.getByRole("link", { name: "Build" }).closest("li"),
    ).toHaveTextContent("Uses Release engineering instead");
    expect(
      screen.queryByRole("button", { name: "Add direct grant for Build" }),
    ).toBeNull();
  });
  it("does not show a broader native connection beyond a local nearer connection", () => {
    const local = { ...build, includeDescendants: false };
    expect(
      effectiveConnectionScopes(local, [local, project], scopes).map(
        (s) => s.id,
      ),
    ).toEqual(["Build"]);
    mount(project, [local, project]);
    expect(
      screen.getByRole("link", { name: "Deploy" }).closest("li"),
    ).toHaveTextContent("Native tools not available here");
  });
  it("previews narrowing native reach separately from recorded command grants", async () => {
    const user = userEvent.setup();
    fake.integrations.previewAccess.mockResolvedValue({
      ...preview,
      lostScopeIds: ["Docs"],
      commandLostScopeIds: ["Docs"],
      shadowedScopeIds: ["Build"],
      agents: [
        {
          id: "a",
          name: "Publisher",
          scopeId: "Docs",
          nativeBefore: true,
          nativeAfter: false,
          commandBefore: true,
          commandAfter: false,
        },
      ],
    });
    mount(project, [project, build]);
    await user.click(
      screen.getByRole("button", { name: "Edit native access" }),
    );
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole("button", { name: "Save access" })).toBeDisabled();
    await chooseOption(
      user,
      dialog.getByLabelText("Native tools available in"),
      "This scope only",
    );
    expect(
      (await dialog.findByRole("link", { name: "Docs" })).closest("li"),
    ).toHaveTextContent(
      "Loses native tools from this connection. Loses command access from this connection.",
    );
    expect(dialog.getByRole("link", { name: "Publisher" })).toBeVisible();
    expect(
      dialog.getByRole("link", { name: "Build" }).closest("li"),
    ).toHaveTextContent("A nearer connection overrides this one");
    await user.click(dialog.getByRole("button", { name: "Save access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        includeDescendants: false,
        commandGrants: project.commandGrants,
        expectedAccessRevision: "review",
      });
    });
  });
  it("defaults a new command grant to local, reviews its reach, and preserves the inherited source", async () => {
    const user = userEvent.setup();
    fake.integrations.previewAccess.mockResolvedValue({
      ...preview,
      commandRetainedScopeIds: ["Docs"],
    });
    mount(project, [project]);
    const edit = screen.getByRole("button", {
      name: "Add direct grant for Docs",
    });
    expect(edit.closest("li")).toHaveTextContent("Inherited from Platform");
    await user.click(edit);
    const d = within(screen.getByRole("dialog"));
    expect(d.getByRole("combobox")).toHaveTextContent("This scope only");
    expect(
      await d.findByText("Keeps command access through Docs, Platform."),
    ).toBeVisible();
    const warning = d.getByText(/gh and Git share access/);
    expect(warning).toHaveTextContent(
      "all repositories and GitHub permissions available to this connection",
    );
    expect(warning).toHaveTextContent(
      "short-lived token for the selected repository",
    );
    expect(warning).not.toHaveTextContent("personal access token");
    expect(warning).toHaveTextContent(
      "copy the token even when its output is redacted",
    );
    await user.click(d.getByRole("button", { name: "Grant direct access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        includeDescendants: true,
        commandGrants: [
          ...project.commandGrants,
          { scopeId: "Docs", includeDescendants: false },
        ],
        expectedAccessRevision: "review",
      });
    });
  });
  it("shows the shared gh and Git PAT warning when widening native reach restores command access", async () => {
    const user = userEvent.setup();
    const connection = {
      ...project,
      authMode: "token" as const,
      includeDescendants: false,
    };
    fake.integrations.previewAccess.mockResolvedValue({
      ...preview,
      commandGainedScopeIds: ["Docs"],
    });
    mount(connection, [connection]);
    await user.click(
      screen.getByRole("button", { name: "Edit native access" }),
    );
    const d = within(screen.getByRole("dialog"));
    await chooseOption(
      user,
      d.getByLabelText("Native tools available in"),
      "Include child scopes",
    );
    const warning = await d.findByText(/gh and Git share access/);
    expect(warning).toHaveTextContent(
      "The personal access token keeps its full permissions.",
    );
    expect(warning).not.toHaveTextContent("short-lived");
    expect(warning).toHaveTextContent(
      "copy the token even when its output is redacted",
    );
  });
  it("edits or revokes one command source without losing the independent child grant", async () => {
    const user = userEvent.setup();
    fake.integrations.previewAccess.mockResolvedValue({
      ...preview,
      commandRetainedScopeIds: ["Docs"],
      commandLostScopeIds: ["Deploy"],
    });
    const original = {
      ...project,
      commandGrants: [
        ...project.commandGrants,
        { scopeId: "Docs", includeDescendants: false },
      ],
    };
    mount(original, [original]);
    const actions = screen.getByRole("button", {
      name: "Command grant actions for Platform",
    });
    await user.click(actions);
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit command grant" }),
    );
    const d = within(screen.getByRole("dialog"));
    await chooseOption(
      user,
      d.getByLabelText("Command grant applies to"),
      "This scope only",
    );
    expect(
      await d.findByText("Keeps command access through Docs."),
    ).toBeVisible();
    expect(d.queryByText(/gh and Git share access/)).toBeNull();
    await user.click(d.getByRole("button", { name: "Cancel" }));
    expect(fake.integrations.update).not.toHaveBeenCalled();
    await user.click(actions);
    await user.click(
      await screen.findByRole("menuitem", { name: "Revoke direct grant" }),
    );
    const revoke = within(screen.getByRole("dialog"));
    expect(
      await revoke.findByText("Keeps command access through Docs."),
    ).toBeVisible();
    await user.click(
      revoke.getByRole("button", { name: "Revoke direct grant" }),
    );
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "parent",
        includeDescendants: true,
        commandGrants: [{ scopeId: "Docs", includeDescendants: false }],
        expectedAccessRevision: "review",
      });
    });
  });
  it("shows agent-specific grants only on their agent's path and keeps unreachable direct grants revocable", async () => {
    const current = { ...agentOnly, commandGrants: project.commandGrants };
    const view = mount(current, [current, project]);
    const row = (
      await screen.findByRole("button", { name: "Add direct grant for Docs" })
    ).closest("li");
    expect(row).toHaveTextContent("Native tools only for Builder");
    expect(row).toHaveTextContent("Inherited from Platform");
    expect(
      screen.queryByRole("button", { name: "Add direct grant for Deploy" }),
    ).toBeNull();
    view.unmount();
    fake.agents.list.mockResolvedValue({
      agents: [{ id: "agent", scopeId: "Design", archivedAt: null }],
    });
    mount(current, [current]);
    expect(
      (
        await screen.findByRole("button", {
          name: "Command grant actions for Platform",
        })
      ).closest("li"),
    ).toHaveTextContent("Inactive grant");
  });
  it("refuses a failed preview and requires reopening after a stale save", async () => {
    const user = userEvent.setup();
    fake.integrations.previewAccess.mockRejectedValueOnce(new Error("failed"));
    fake.integrations.update.mockRejectedValueOnce(
      new ORPCError("INTEGRATION_CHANGED", { defined: true, status: 409 }),
    );
    const { queryClient } = mount(project, [project]);
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    await user.click(
      screen.getByRole("button", { name: "Add direct grant for Docs" }),
    );
    const d = within(screen.getByRole("dialog"));
    await d.findByText("Access changes could not be loaded.");
    expect(
      d.getByRole("button", { name: "Grant direct access" }),
    ).toBeDisabled();
    await user.click(d.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(
        d.getByRole("button", { name: "Grant direct access" }),
      ).not.toBeDisabled();
    });
    await user.click(d.getByRole("button", { name: "Grant direct access" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Access changed",
    );
    expect(invalidate).toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("checks the dialog's opening snapshot before previewing another reach", async () => {
    const user = userEvent.setup();
    fake.integrations.previewAccess.mockRejectedValue(
      new ORPCError("INTEGRATION_CHANGED", { defined: true, status: 409 }),
    );
    const { refresh } = mount(project, [project]);
    await user.click(
      screen.getByRole("button", { name: "Edit native access" }),
    );
    refresh({ ...project, authMode: "token", commandGrants: [] });
    const d = within(screen.getByRole("dialog"));
    await chooseOption(
      user,
      d.getByLabelText("Native tools available in"),
      "This scope only",
    );
    expect(await d.findByRole("alert")).toHaveTextContent("Close and reopen");
    expect(fake.integrations.previewAccess.mock.calls[0]?.[0]).toMatchObject({
      expectedAccess: {
        authMode: "github_app",
        includeDescendants: true,
        commandGrants: project.commandGrants,
      },
    });
    expect(d.getByRole("button", { name: "Save access" })).toBeDisabled();
    expect(fake.integrations.update).not.toHaveBeenCalled();
  });
  it("widens a local-only source on a personal connection's eligible ancestor path", async () => {
    const user = userEvent.setup();
    const connection = {
      ...agentOnly,
      commandGrants: [{ scopeId: "Platform", includeDescendants: false }],
    };
    fake.integrations.previewAccess.mockResolvedValue({
      ...preview,
      agents: [
        {
          id: "agent",
          name: "Builder",
          scopeId: "Docs",
          nativeBefore: true,
          nativeAfter: true,
          commandBefore: false,
          commandAfter: true,
        },
      ],
    });
    mount(connection, [connection]);
    const actions = await screen.findByRole("button", {
      name: "Command grant actions for Platform",
    });
    expect(actions.closest("li")).toHaveTextContent("Inactive grant");
    await user.click(actions);
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit command grant" }),
    );
    const d = within(screen.getByRole("dialog"));
    await chooseOption(
      user,
      d.getByLabelText("Command grant applies to"),
      "Include child scopes",
    );
    expect(
      (await d.findByRole("link", { name: "Builder" })).closest("li"),
    ).toHaveTextContent("Docs: Keeps native tools. Gains command access.");
    expect(d.queryByText(/Narrowing it does not restore/)).toBeNull();
    await user.click(d.getByRole("button", { name: "Save access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: connection.id,
        includeDescendants: true,
        commandGrants: [{ scopeId: "Platform", includeDescendants: true }],
        expectedAccessRevision: "review",
      });
    });
  });
  it("narrows an inactive recorded grant without restoring access", async () => {
    const user = userEvent.setup();
    const recorded = {
      ...project,
      includeDescendants: false,
      commandGrants: [{ scopeId: "Docs", includeDescendants: true }],
    };
    const view = mount(recorded, [recorded]);
    const actions = screen.getByRole("button", {
      name: "Command grant actions for Docs",
    });
    expect(actions.closest("li")).toHaveTextContent("Inactive grant");
    await user.click(actions);
    await user.click(
      await screen.findByRole("menuitem", { name: "Edit command grant" }),
    );
    const d = within(screen.getByRole("dialog"));
    expect(d.getByText(/This grant is inactive/)).toBeVisible();
    await chooseOption(
      user,
      d.getByLabelText("Command grant applies to"),
      "This scope only",
    );
    await user.click(d.getByRole("button", { name: "Save access" }));
    await waitFor(() => {
      expect(fake.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: recorded.id,
        includeDescendants: false,
        commandGrants: [{ scopeId: "Docs", includeDescendants: false }],
        expectedAccessRevision: "review",
      });
    });
    view.refresh({
      ...recorded,
      commandGrants: [{ scopeId: "Docs", includeDescendants: false }],
    });
    expect(actions.closest("li")).toHaveTextContent("Inactive grant");
    await user.click(actions);
    expect(
      await screen.findByRole("menuitem", { name: "Revoke direct grant" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Edit command grant" }),
    ).toBeNull();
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
});
