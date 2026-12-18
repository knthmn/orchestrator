import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ScopeContentsDto, ScopeDto } from "@/definitions/scope.defn";

const fake = vi.hoisted(() => ({
  client: { scopes: { contents: vi.fn(), delete: vi.fn() } },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick?: () => void;
  }) => (
    <a href="#target" onClick={onClick}>
      {children}
    </a>
  ),
}));

const { DeleteScopeDialog } = await import("./DeleteScopeDialog");
const { orpc } = await import("@/lib/orpc");

const team: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "team",
  name: "Team",
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
};

const contents = (overrides: Partial<ScopeContentsDto>): ScopeContentsDto => ({
  scopeId: team.id,
  agents: 0,
  secrets: 0,
  skills: 0,
  triggers: 0,
  integrations: 0,
  ...overrides,
});

function renderDialog(onDeleted = vi.fn(), cached?: ScopeContentsDto[]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  if (cached !== undefined) {
    queryClient.setQueryData(orpc.scopes.contents.queryKey(), {
      scopes: cached,
    });
  }
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <DeleteScopeDialog
          scope={team}
          onClose={vi.fn()}
          onDeleted={onDeleted}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return onDeleted;
}

beforeEach(() => {
  fake.client.scopes.contents.mockReset();
  fake.client.scopes.delete.mockReset();
});

describe("DeleteScopeDialog", () => {
  it("lists what keeps a scope from being deleted and keeps Delete disabled", async () => {
    fake.client.scopes.contents.mockResolvedValue({
      scopes: [
        contents({
          agents: 2,
          secrets: 1,
        }),
      ],
    });
    renderDialog();

    const dialog = await screen.findByRole("alertdialog");
    const agents = await within(dialog).findByText(
      "Agents, archived ones included",
    );
    expect(agents.parentElement).toHaveTextContent("2");
    expect(within(dialog).queryByText("Secrets")).toBeNull();
    expect(within(dialog).queryByText("Skills")).toBeNull();
    expect(
      within(dialog).getByRole("button", { name: "Delete scope" }),
    ).toBeDisabled();
  });

  it("allows deleting a scope that only has grants and says they go", async () => {
    fake.client.scopes.contents.mockResolvedValue({
      scopes: [contents({ secrets: 2, integrations: 1 })],
    });
    renderDialog();

    expect(
      await screen.findByText(
        "The scope is empty. Deleting it also removes 3 grants of secrets and connections to it, and cannot be undone.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Delete scope" })).toBeEnabled();
  });

  it("keeps Delete disabled and claims nothing when the contents fail to load", async () => {
    fake.client.scopes.contents.mockRejectedValue(new Error("down"));
    renderDialog();

    expect(
      await screen.findByText(
        "The contents of the scope could not be loaded. Only an empty scope can be deleted.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByText("The scope is empty. Deleting it cannot be undone."),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Delete scope" })).toBeDisabled();
  });

  it("keeps Delete disabled while the contents load", () => {
    fake.client.scopes.contents.mockReturnValue(new Promise(() => undefined));
    renderDialog();

    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking what the scope holds",
    );
    expect(screen.getByRole("button", { name: "Delete scope" })).toBeDisabled();
  });

  it("keeps Delete disabled while cached counts refetch", () => {
    fake.client.scopes.contents.mockReturnValue(new Promise(() => undefined));
    renderDialog(vi.fn(), [contents({})]);

    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking what the scope holds",
    );
    expect(screen.getByRole("button", { name: "Delete scope" })).toBeDisabled();
  });

  it("deletes an empty scope", async () => {
    const user = userEvent.setup();
    fake.client.scopes.contents.mockResolvedValue({
      scopes: [contents({})],
    });
    fake.client.scopes.delete.mockResolvedValue(team);
    const onDeleted = renderDialog();

    expect(
      await screen.findByText(
        "The scope is empty. Deleting it cannot be undone.",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Delete scope" }));
    expect(fake.client.scopes.delete).toHaveBeenCalledWith(
      { scopeId: team.id },
      expect.anything(),
    );
    await vi.waitFor(() => {
      expect(onDeleted).toHaveBeenCalledWith("Team");
    });
  });
});
