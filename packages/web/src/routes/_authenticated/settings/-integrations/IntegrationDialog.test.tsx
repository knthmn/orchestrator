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
import type { SecretDto } from "@/definitions/secret.defn";
import { orpc } from "@/lib/orpc";

const fake = vi.hoisted(() => ({
  client: {
    integrations: {
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      list: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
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
  for (const mock of Object.values(fake.client.integrations)) mock.mockReset();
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
    kind: "plain",
    name: "Plain",
    credentialDescription: "Token of the plain service",
    signingSecretDescription: null,
    configFields: [],
  },
  {
    kind: "signed",
    name: "Signed",
    credentialDescription: "Token of the signed service",
    signingSecretDescription: "Webhook secret of the signed service",
    configFields: [],
  },
];

const secret = (key: string, scopeId: string): SecretDto => ({
  id: `s-${key}`,
  scopeId,
  key,
  description: "",
  valueSetAt: null,
  agentIds: [],
  grants: [],
  triggerNames: [],
  createdAt: new Date(),
});
const secrets = [secret("org-token", ROOT_ID), secret("team-token", TEAM_ID)];

mockElementSize();

describe("IntegrationDialog", () => {
  it("defaults new integrations to the viewed scope", () => {
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        secrets={secrets}
        defaultScopeId={scopes[1]?.id}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText("Scope")).toHaveTextContent("Team");
  });
  it("creates an integration of any kind, with a signing secret only where the kind has one", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    fake.client.integrations.create
      .mockRejectedValueOnce(
        new ORPCError("INTEGRATION_EXISTS", { defined: true, status: 409 }),
      )
      .mockResolvedValueOnce({ integrationId: "i1" });
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        secrets={secrets}
        onSaved={onSaved}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText("Signing secret")).toBeNull();
    await user.click(screen.getByLabelText("Credential"));
    expect(
      (await screen.findAllByRole("option")).map((o) => o.textContent),
    ).toEqual(["None", "org-token"]);
    await user.keyboard("{Escape}");
    expect(screen.getByText("Token of the plain service")).toBeVisible();

    await chooseOption(user, screen.getByLabelText("Service"), "Signed");
    await user.click(screen.getByLabelText("Scope"));
    await user.click(await screen.findByRole("option", { name: /^Team/ }));
    await chooseOption(user, screen.getByLabelText("Credential"), "team-token");
    expect(
      screen.getByText("Webhook secret of the signed service"),
    ).toBeVisible();
    await chooseOption(
      user,
      screen.getByLabelText("Signing secret"),
      "org-token",
    );
    await user.click(
      screen.getByRole("button", { name: "Create integration" }),
    );
    expect(
      await screen.findByText("This scope already has a Signed integration."),
    ).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Create integration" }),
    );
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith("Signed");
    });
    expect(fake.client.integrations.create.mock.calls[1]?.[0]).toEqual({
      scopeId: TEAM_ID,
      kind: "signed",
      credentialKey: "team-token",
      signingSecretKey: "org-token",
    });
  });

  it("drops secrets the new scope cannot see and names a missing secret", async () => {
    const user = userEvent.setup();
    fake.client.integrations.create.mockRejectedValueOnce(
      new ORPCError("SECRET_NOT_FOUND", {
        defined: true,
        status: 400,
        data: { key: "org-token" },
      }),
    );
    renderWithProviders(
      <IntegrationDialog
        kinds={kinds}
        scopes={scopes}
        secrets={secrets}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByLabelText("Scope"));
    await user.click(await screen.findByRole("option", { name: /^Team/ }));
    await chooseOption(user, screen.getByLabelText("Credential"), "team-token");
    await chooseOption(user, screen.getByLabelText("Scope"), "Organization");
    expect(screen.getByLabelText("Credential")).toHaveTextContent("None");

    await chooseOption(user, screen.getByLabelText("Credential"), "org-token");
    await user.click(
      screen.getByRole("button", { name: "Create integration" }),
    );
    const credential = screen.getByLabelText("Credential");
    await waitFor(() => {
      expect(credential).toHaveAttribute("aria-invalid", "true");
    });
    expect(credential).toHaveAccessibleDescription(
      /The secret org-token does not belong to this scope/,
    );
  });

  it("edits the secrets of an integration", async () => {
    const user = userEvent.setup();
    fake.client.integrations.update.mockResolvedValue(undefined);
    const integration = {
      id: "i1",
      scopeId: ROOT_ID,
      kind: "signed",
      kindName: "Signed",
      credential: { key: "org-token", scopeId: ROOT_ID, valueSet: true },
      signingSecret: null,
    } as IntegrationDto;
    renderWithProviders(
      <IntegrationDialog
        integration={integration}
        kinds={kinds}
        scopes={scopes}
        secrets={secrets}
        onSaved={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText("Scope")).toBeNull();
    await chooseOption(user, screen.getByLabelText("Credential"), "None");
    await chooseOption(
      user,
      screen.getByLabelText("Signing secret"),
      "org-token",
    );
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(fake.client.integrations.update.mock.calls[0]?.[0]).toEqual({
        integrationId: "i1",
        credentialKey: null,
        signingSecretKey: "org-token",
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
            kindName: "Plain",
            credential: { key: "org-token", scopeId: ROOT_ID, valueSet: true },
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
        secrets={secrets}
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

    await chooseOption(user, screen.getByLabelText("Credential"), "None");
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
            kindName: "Plain",
            credential: { key: "org-token", scopeId: ROOT_ID, valueSet: true },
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
        secrets={secrets}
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
          secrets={[]}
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
        integration={{ id: "i1", kindName: "Signed" } as IntegrationDto}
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
