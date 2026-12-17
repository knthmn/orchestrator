import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type {
  IntegrationDto,
  IntegrationKindDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import { orpc } from "@/lib/orpc";

const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      create: vi.fn(),
      previewAccess: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(),
    },
    oauth: {
      apps: vi.fn(),
      startLink: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}));
const { IntegrationDialog } = await import("./IntegrationDialog");
const { DeleteIntegrationDialog } = await import("./DeleteIntegrationDialog");

function renderWithProviders(
  node: ReactNode,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  }),
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{node}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const mock of [
    ...Object.values(fake.client.integrations),
    ...Object.values(fake.client.oauth),
  ])
    mock.mockReset();
  fake.client.integrations.previewAccess.mockResolvedValue({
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
  });
});

const ROOT_ID = "00000000-0000-4000-8000-000000000001";
const TEAM_ID = "00000000-0000-4000-8000-000000000002";

const scopes: ScopeDto[] = [
  {
    id: ROOT_ID,
    parentId: null,
    slug: "organization",
    name: "Organization",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(),
  },
  {
    id: TEAM_ID,
    parentId: ROOT_ID,
    slug: "team",
    name: "Team",
    color: "gray",
    instructions: "",
    defaultAgentId: null,
    createdAt: new Date(),
  },
];

const kinds: IntegrationKindDto[] = [
  {
    kind: "github",
    name: "GitHub",
    credentialDescription: "",
    signingSecretDescription: "Webhook signing secret",
    configFields: [],
  },
  {
    kind: "notion",
    name: "Notion",
    credentialDescription: "",
    signingSecretDescription: "Notion verification token",
    configFields: [],
  },
];

mockElementSize();

describe("IntegrationDialog", () => {
  it("lists the permissions a Google app asks for before sign-in", async () => {
    const user = userEvent.setup();
    fake.client.oauth.apps.mockResolvedValue({
      redirectUri: "https://app.example.test/oauth/callback",
      apps: [
        {
          id: "00000000-0000-4000-8000-0000000000a1",
          name: "Fake Provider",
          provider: "generic",
          scopes: "openid email",
        },
        {
          id: "00000000-0000-4000-8000-0000000000a2",
          name: "Workspace",
          provider: "google",
          scopes:
            "openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly",
        },
      ],
    });
    renderWithProviders(
      <IntegrationDialog
        kinds={[
          ...kinds,
          {
            kind: "oauth",
            name: "OAuth account",
            credentialDescription: "",
            signingSecretDescription: null,
            configFields: [],
          },
        ]}
        scopes={scopes}
        defaultScopeId={TEAM_ID}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await chooseOption(
      user,
      screen.getByLabelText("Service"),
      "Google account",
    );
    expect(await screen.findByLabelText("Google app")).toHaveTextContent(
      "Workspace",
    );
    await user.click(screen.getByRole("tab", { name: "Permissions 2" }));
    expect(
      screen.getByText(
        "Google will ask for these 2 permissions. You will be able to selectively grant these individually during authentication.",
      ),
    ).toBeVisible();
    expect(screen.getByText("gmail.readonly")).toBeVisible();
    expect(screen.getByText("calendar.readonly")).toBeVisible();
    expect(
      screen.getByRole("button", { name: /^Google Calendar/ }),
    ).toBeVisible();
  });

  it("links an OAuth account by starting sign-in with the chosen app, scope and reach", async () => {
    const user = userEvent.setup();
    const assign = vi.fn();
    vi.stubGlobal("location", { href: window.location.href, assign });
    fake.client.oauth.apps.mockResolvedValue({
      redirectUri: "https://app.example.test/oauth/callback",
      apps: [
        {
          id: "00000000-0000-4000-8000-0000000000a1",
          name: "Fake Provider",
          provider: "generic",
          scopes: "openid email",
        },
      ],
    });
    fake.client.oauth.startLink.mockResolvedValue({
      url: "https://auth.example.test/authorize?state=synthetic",
    });
    renderWithProviders(
      <IntegrationDialog
        kinds={[
          ...kinds,
          {
            kind: "oauth",
            name: "OAuth account",
            credentialDescription: "",
            signingSecretDescription: null,
            configFields: [],
          },
        ]}
        scopes={scopes}
        defaultScopeId={TEAM_ID}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await chooseOption(
      user,
      screen.getByLabelText("Service"),
      "Custom OAuth account",
    );
    expect(await screen.findByLabelText("OAuth app")).toHaveTextContent(
      "Fake Provider",
    );
    expect(screen.queryByLabelText("Personal access token")).toBeNull();
    await chooseOption(
      user,
      screen.getByLabelText("Native tools available in"),
      "Include child scopes",
    );
    const submit = screen.getByRole("button", { name: "Continue to sign in" });
    await waitFor(() => {
      expect(submit).toBeEnabled();
    });
    await user.click(submit);
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(
        "https://auth.example.test/authorize?state=synthetic",
      );
    });
    expect(fake.client.oauth.startLink.mock.calls[0]?.[0]).toEqual({
      appId: "00000000-0000-4000-8000-0000000000a1",
      scopeId: TEAM_ID,
      includeDescendants: true,
      expectedAccessRevision: "review",
    });
    vi.unstubAllGlobals();
  });
  it("defaults new integrations to the viewed scope", () => {
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        defaultScopeId={scopes[1]?.id}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "Owner scope" }),
    ).toHaveTextContent("Team");
    expect(
      screen.getByText("Native tools do not grant gh or Git command access."),
    ).toBeVisible();
  });
  it.each([
    { commandGrants: [] },
    { commandGrants: [{ scopeId: ROOT_ID, includeDescendants: false }] },
  ])(
    "discloses the PAT exposure before saving even when the open editor has no command grants (%j)",
    async ({ commandGrants }) => {
      const user = userEvent.setup();
      renderWithProviders(
        <IntegrationDialog
          integration={
            {
              id: "i1",
              kind: "github",
              name: "Release",
              scopeId: ROOT_ID,
              authMode: "github_app",
              commandGrants,
            } as IntegrationDto
          }
          kinds={kinds}
          scopes={scopes}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await chooseOption(
        user,
        screen.getByLabelText("Authentication"),
        "Personal access token",
      );
      const warning = screen.getByText(/gh and Git share access/);
      expect(warning).toHaveTextContent(
        "The personal access token keeps its full permissions.",
      );
      expect(warning).not.toHaveTextContent("short-lived");
    },
  );
  it("requires review of a new local shadow even when its descendants lose their former connection", async () => {
    const user = userEvent.setup();
    let finish: (() => void) | undefined;
    fake.client.integrations.previewAccess.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({
              revision: "shadow-review",
              gainedScopeIds: [ROOT_ID],
              lostScopeIds: [],
              commandGainedScopeIds: [],
              commandLostScopeIds: [],
              commandRetainedScopeIds: [],
              shadowedScopeIds: [],
              blockedScopeIds: [],
              agents: [],
              displacedAccess: [
                {
                  scopeId: ROOT_ID,
                  agentId: null,
                  agentName: null,
                  previous: { id: "old", name: "Former", command: true },
                  replacement: { name: "proposed", command: false },
                },
                {
                  scopeId: TEAM_ID,
                  agentId: null,
                  agentName: null,
                  previous: { id: "old", name: "Former", command: true },
                  replacement: null,
                },
              ],
            });
          };
        }),
    );
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("Connection name"), "Release");
    const submit = screen.getByRole("button", { name: "Create integration" });
    expect(submit).toBeDisabled();
    expect(fake.client.integrations.create).not.toHaveBeenCalled();
    finish?.();
    expect(
      await screen.findByText(/Switches to Release without command access/),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Previously used Former with command access.*No replacement/,
      ),
    ).toBeVisible();
    expect(submit).toBeEnabled();
  });
  it("validates GitHub App fields together, preserves a pasted multiline private key, and keeps credentials out of mutation variables", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient();
    const onSaved = vi.fn();
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        defaultScopeId={TEAM_ID}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
      queryClient,
    );
    await user.type(
      screen.getByLabelText("Connection name"),
      "Release engineering",
    );
    await user.type(screen.getByLabelText("App ID"), "123");
    const create = screen.getByRole("button", { name: "Create integration" });
    await user.click(create);
    expect(fake.client.integrations.create).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Installation ID"), "456");
    const key = screen.getByLabelText("App private key");
    expect(key).toHaveAttribute("type", "password");
    await user.click(key);
    await user.paste("synthetic\nmultiline");
    await user.type(
      screen.getByLabelText("Webhook signing secret"),
      "sample-signing",
    );
    await user.click(create);
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith("Release engineering");
    });
    expect(fake.client.integrations.create.mock.calls[0]?.[0]).toEqual({
      expectedAccessRevision: "review",
      commandGrants: [],
      includeDescendants: false,
      kind: "github",
      scopeId: TEAM_ID,
      name: "Release engineering",
      authMode: "github_app",
      credentialValue: JSON.stringify({
        appId: "123",
        installationId: "456",
        privateKey: "synthetic\nmultiline",
      }),
      signingSecretValue: "sample-signing",
    });
    const variables = queryClient.getMutationCache().getAll()[0]
      ?.state.variables;
    expect(variables).not.toHaveProperty("credentialValue");
    expect(variables).not.toHaveProperty("signingSecretValue");
  });
  it("saves a PAT, reports duplicate connections, and discards credential drafts when switching services", async () => {
    const user = userEvent.setup();
    fake.client.integrations.create
      .mockRejectedValueOnce(
        new ORPCError("INTEGRATION_EXISTS", { defined: true, status: 409 }),
      )
      .mockResolvedValue(undefined);
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.type(screen.getByLabelText("Connection name"), "Mirror");
    await chooseOption(
      user,
      screen.getByLabelText("Authentication"),
      "Personal access token",
    );
    expect(screen.getByText(/fine-grained or classic/)).toBeVisible();
    await user.type(
      screen.getByLabelText("Personal access token"),
      "sample-pat",
    );
    await user.type(
      screen.getByLabelText("Webhook signing secret"),
      "sample-signing",
    );
    const create = screen.getByRole("button", { name: "Create integration" });
    await user.click(create);
    expect(
      await screen.findByText("This scope already has a GitHub integration."),
    ).toBeVisible();
    expect(fake.client.integrations.create.mock.calls[0]?.[0]).toMatchObject({
      authMode: "token",
      credentialValue: "sample-pat",
      signingSecretValue: "sample-signing",
    });
    await chooseOption(user, screen.getByLabelText("Service"), "Notion");
    expect(screen.queryByLabelText("Webhook signing secret")).toBeNull();
    expect(screen.getByLabelText("Internal connection token")).toHaveValue("");
    expect(screen.getByText("Webhook verification")).toBeVisible();
    await user.type(
      screen.getByLabelText("Internal connection token"),
      "sample-notion",
    );
    await user.click(create);
    await waitFor(() => {
      expect(fake.client.integrations.create.mock.calls[1]?.[0]).toEqual({
        expectedAccessRevision: "review",
        commandGrants: [],
        includeDescendants: false,
        kind: "notion",
        scopeId: ROOT_ID,
        name: "Mirror",
        authMode: "token",
        credentialValue: "sample-notion",
      });
    });
  });
  it("renames a connection without submitting untouched credentials, and rotates only the supplied token", async () => {
    const user = userEvent.setup();
    const integration = {
      id: "i1",
      name: "Library",
      kind: "notion",
      authMode: "token",
      credential: { valueSet: true },
      signingSecret: { valueSet: true, recorded: true },
    } as IntegrationDto;
    renderWithProviders(
      <IntegrationDialog
        integration={integration}
        kinds={kinds}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole("combobox", { name: "Owner scope" })).toBeNull();
    expect(screen.getByLabelText("Internal connection token")).toHaveValue("");
    await user.type(screen.getByLabelText("Connection name"), " notes");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        name: "Library notes",
      });
    });
    await user.type(
      screen.getByLabelText("Internal connection token"),
      "replacement-notion",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[1]?.[0]).toEqual({
        integrationId: "i1",
        name: "Library notes",
        credentialValue: "replacement-notion",
      });
    });
  });

  it("clears a replacement draft when removal is selected and removes only the credential on save", async () => {
    const user = userEvent.setup();
    const integration = {
      id: "i1",
      name: "Mirror",
      kind: "github",
      authMode: "token",
      credential: { valueSet: true },
      signingSecret: { valueSet: true, recorded: false },
    } as IntegrationDto;
    renderWithProviders(
      <IntegrationDialog
        integration={integration}
        kinds={kinds}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const remove = screen.getByRole("checkbox", {
      name: "Remove stored credential",
    });
    await user.type(
      screen.getByLabelText("Personal access token"),
      "discarded-sample",
    );
    await user.click(remove);
    expect(screen.queryByLabelText("Personal access token")).toBeNull();
    await user.click(remove);
    expect(screen.getByLabelText("Personal access token")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
      });
    });
    await user.click(remove);
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[1]?.[0]).toEqual({
        integrationId: "i1",
        credentialValue: null,
      });
    });
  });

  it("edits the config fields of a kind, sends stored values for untouched entries, and points at a rejected entry", async () => {
    const user = userEvent.setup();
    fake.client.integrations.update
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        new ORPCError("CONFIG_INVALID", {
          defined: true,
          status: 400,
          data: {
            message: "The property Owner of Tasks is not a relation.",
            field: "parentRelations",
            row: 1,
            column: "property",
          },
        }),
      )
      .mockResolvedValueOnce(undefined);
    const field = {
      name: "parentRelations",
      label: "Parent relations",
      description: "Relations that point to parent pages.",
      columns: [
        {
          name: "database",
          label: "Database",
          description: "The database: its ID or URL.",
        },
        {
          name: "property",
          label: "Relation property",
          description: "The name or ID of a relation property.",
        },
      ],
      maxRows: 8,
    };
    renderWithProviders(
      <IntegrationDialog
        integration={{
          ...({
            id: "i1",
            scopeId: ROOT_ID,
            name: "Sample",
            authMode: "token",
            kindName: "Plain",
            credential: { valueSet: true },
            signingSecret: null,
          } as IntegrationDto),
          kind: "plain",
          configFields: [
            {
              ...field,
              rows: [
                {
                  values: { database: "db-1", property: "prj%3D" },
                  labels: { database: "Tasks", property: "Projects" },
                },
              ],
            },
          ],
        }}
        kinds={[]}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("group", { name: "Parent relations" }),
    ).toHaveAccessibleDescription("Relations that point to parent pages.");
    const database = screen.getByLabelText("Database, entry 1");
    expect(database).toHaveValue("Tasks");
    expect(database).toHaveAccessibleDescription(
      "Database: The database: its ID or URL.",
    );
    expect(screen.getByLabelText("Relation property, entry 1")).toHaveValue(
      "Projects",
    );

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update).toHaveBeenCalledTimes(1);
    });
    expect(
      fake.client.integrations.update.mock.calls[0]?.[0],
    ).not.toHaveProperty("config");

    await user.click(
      screen.getByRole("button", { name: "Add to Parent relations" }),
    );
    expect(screen.getByLabelText("Database, entry 2")).toHaveFocus();
    await user.click(
      screen.getByRole("button", { name: "Add to Parent relations" }),
    );
    const added = screen.getByLabelText("Database, entry 3");
    expect(added).toHaveFocus();
    await user.type(added, "db-2");
    await user.type(
      screen.getByLabelText("Relation property, entry 3"),
      "Owner",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    const rejected = screen.getByLabelText("Relation property, entry 3");
    await waitFor(() => {
      expect(rejected).toHaveFocus();
    });
    expect(rejected).toHaveAttribute("aria-invalid", "true");
    expect(rejected).toHaveAccessibleDescription(
      /The property Owner of Tasks is not a relation\./,
    );
    expect(screen.getByLabelText("Database, entry 2")).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(
      screen.getByText("Check entry 3 of Parent relations."),
    ).toHaveAttribute("role", "alert");
    expect(fake.client.integrations.update.mock.calls[1]?.[0]).toMatchObject({
      config: {
        parentRelations: [
          { database: "db-1", property: "prj%3D" },
          { database: "db-2", property: "Owner" },
        ],
      },
    });

    await user.click(screen.getByRole("button", { name: "Remove entry 3" }));
    expect(
      screen.getByRole("button", { name: "Remove entry 2" }),
    ).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Remove entry 2" }));
    expect(
      screen.getByRole("button", { name: "Remove entry 1" }),
    ).toHaveFocus();
    const property = screen.getByLabelText("Relation property, entry 1");
    await user.clear(property);
    await user.type(property, "Projects");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[2]?.[0]).toMatchObject({
        config: {
          parentRelations: [{ database: "db-1", property: "Projects" }],
        },
      });
    });
  });

  it("sends what the user typed for a stored entry once any of its cells changed, and focuses a field-level error", async () => {
    const user = userEvent.setup();
    fake.client.integrations.update.mockRejectedValueOnce(
      new ORPCError("CONFIG_INVALID", {
        defined: true,
        status: 400,
        data: {
          message: "Parent relations takes at most 8 entries.",
          field: "parentRelations",
        },
      }),
    );
    const field = {
      name: "parentRelations",
      label: "Parent relations",
      description: "Relations that point to parent pages.",
      columns: [
        { name: "database", label: "Database", description: "ID or URL." },
        { name: "property", label: "Relation property", description: "" },
      ],
      maxRows: 8,
    };
    renderWithProviders(
      <IntegrationDialog
        integration={{
          ...({
            id: "i1",
            configRevision: "a".repeat(64),
            scopeId: ROOT_ID,
            name: "Sample",
            authMode: "token",
            kindName: "Plain",
            credential: { valueSet: true },
            signingSecret: null,
          } as IntegrationDto),
          kind: "plain",
          configFields: [
            {
              ...field,
              rows: [
                {
                  values: { database: "db-1", property: "prj%3D" },
                  labels: { database: "Tasks", property: "Projects" },
                },
              ],
            },
          ],
        }}
        kinds={[]}
        scopes={scopes}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    const database = screen.getByLabelText("Database, entry 1");
    await user.clear(database);
    await user.type(database, "db-9");
    await user.click(screen.getByRole("button", { name: "Save" }));
    const message = await screen.findByText(
      "Parent relations takes at most 8 entries.",
    );
    await waitFor(() => {
      expect(message).toHaveFocus();
    });
    expect(screen.getByText("Check Parent relations.")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(fake.client.integrations.update.mock.calls[0]?.[0]).toMatchObject({
      config: { parentRelations: [{ database: "db-9", property: "Projects" }] },
      expectedConfigRevision: "a".repeat(64),
    });
  });

  it("keeps the draft after a stale settings conflict and refreshes the revision for reopening", async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    const snapshot = (
      value: string,
      configRevision: string,
    ): IntegrationDto => ({
      ...({
        id: "i1",
        scopeId: ROOT_ID,
        kind: "plain",
        name: "Sample",
        authMode: "token",
        kindName: "Plain",
        credential: null,
        signingSecret: null,
      } as IntegrationDto),
      configRevision,
      configFields: [
        {
          name: "routes",
          label: "Routes",
          description: "Allowed routes",
          maxRows: 5,
          columns: [
            { name: "value", label: "Value", description: "Route value" },
          ],
          rows: [{ values: { value }, labels: { value } }],
        },
      ],
    });
    const oldRevision = "a".repeat(64);
    const newRevision = "b".repeat(64);
    const old = snapshot("original", oldRevision);
    const fresh = snapshot("manager edit", newRevision);
    const list = orpc.integrations.list.queryOptions();
    queryClient.setQueryData(list.queryKey, { integrations: [old] });
    fake.client.integrations.list.mockResolvedValue({ integrations: [fresh] });
    fake.client.integrations.update
      .mockRejectedValueOnce(
        new ORPCError("INTEGRATION_CHANGED", { defined: true, status: 409 }),
      )
      .mockResolvedValueOnce(undefined);
    const open = (integration: IntegrationDto) =>
      renderWithProviders(
        <IntegrationDialog
          integration={integration}
          kinds={kinds}
          scopes={scopes}
          onSaved={vi.fn()}
          onClose={vi.fn()}
        />,
        queryClient,
      );
    const dialog = open(old);
    const value = screen.getByLabelText("Value, entry 1");
    await user.clear(value);
    await user.type(value, "unsaved draft");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Close and reopen it",
    );
    expect(value).toHaveValue("unsaved draft");
    dialog.unmount();

    const refreshed = await queryClient.query(list);
    expect(refreshed.integrations[0]?.configRevision).toBe(newRevision);
    open(refreshed.integrations[0] ?? old);
    const reopened = screen.getByLabelText("Value, entry 1");
    expect(reopened).toHaveValue("manager edit");
    await user.clear(reopened);
    await user.type(reopened, "my edit");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[1]?.[0]).toMatchObject({
        expectedConfigRevision: newRevision,
        config: { routes: [{ value: "my edit" }] },
      });
    });
  });

  it("deletes an integration", async () => {
    const user = userEvent.setup();
    const onDeleted = vi.fn();
    fake.client.integrations.delete.mockResolvedValue(undefined);
    renderWithProviders(
      <DeleteIntegrationDialog
        integration={{ id: "i1", name: "Signed" } as IntegrationDto}
        scopeName="Team"
        onClose={vi.fn()}
        onDeleted={onDeleted}
      />,
    );
    expect(
      screen.getByText("Delete the Signed integration of Team?"),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Delete integration" }),
    );
    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledWith("Signed");
    });
    expect(fake.client.integrations.delete.mock.calls[0]?.[0]).toEqual({
      integrationId: "i1",
    });
  });
});
