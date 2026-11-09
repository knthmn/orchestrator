import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type {
  IntegrationDto,
  IntegrationKindDto,
} from "@/definitions/integration.defn";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";

const fake = vi.hoisted(() => ({
  client: {
    integrations: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { IntegrationDialog } = await import("./IntegrationDialog");
const { DeleteIntegrationDialog } = await import("./DeleteIntegrationDialog");

function renderWithProviders(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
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

const kinds: IntegrationKindDto[] = [
  {
    kind: "plain",
    name: "Plain",
    credentialDescription: "Token of the plain service",
    signingSecretDescription: null,
  },
  {
    kind: "signed",
    name: "Signed",
    credentialDescription: "Token of the signed service",
    signingSecretDescription: "Webhook secret of the signed service",
  },
];

const secret = (key: string, scopeId: string): SecretDto => ({
  id: `s-${key}`,
  scopeId,
  key,
  description: "",
  valueSetAt: null,
  agentIds: [],
  triggerNames: [],
  createdAt: new Date(),
});
const secrets = [secret("org-token", ROOT_ID), secret("team-token", TEAM_ID)];

describe("IntegrationDialog", () => {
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
    await chooseOption(user, screen.getByLabelText("Scope"), "Team");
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
    await chooseOption(user, screen.getByLabelText("Scope"), "Team");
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
