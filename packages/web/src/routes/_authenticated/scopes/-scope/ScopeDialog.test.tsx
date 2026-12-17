import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { ScopeDto } from "@/definitions/scope.defn";

const fake = vi.hoisted(() => ({
  client: {
    scopes: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

mockElementSize();

const { ScopeDialog } = await import("./ScopeDialog");

const root: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "general",
  name: "General",
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(0),
};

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
  fake.client.scopes.create.mockReset();
  fake.client.scopes.update.mockReset();
  fake.client.scopes.list.mockResolvedValue({ scopes: [root] });
});

describe("ScopeDialog", () => {
  it("creates a scope and shows a taken name", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    const team: ScopeDto = {
      ...root,
      id: "00000000-0000-4000-8000-000000000002",
      slug: "team-a",
      name: "Team A",
    };
    fake.client.scopes.create
      .mockRejectedValueOnce(
        new ORPCError("NAME_TAKEN", { defined: true, status: 409 }),
      )
      .mockResolvedValueOnce(team);
    renderWithProviders(<ScopeDialog onSaved={onSaved} onClose={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Create scope" }));
    expect(
      await screen.findByText("Enter a name for the scope."),
    ).toBeVisible();
    expect(fake.client.scopes.create).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText("Name"), " Team A ");
    await user.click(screen.getByRole("button", { name: "Create scope" }));
    expect(
      await screen.findByText(
        "Another scope has this name. Choose another name.",
      ),
    ).toBeVisible();
    expect(fake.client.scopes.create.mock.calls[0]?.[0]).toEqual({
      name: "Team A",
    });

    await user.click(screen.getByRole("button", { name: "Create scope" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(team);
    });
  });

  it("saves a changed color with the name", async () => {
    const user = userEvent.setup();
    fake.client.scopes.update.mockResolvedValueOnce({ ...root, color: "teal" });
    renderWithProviders(
      <ScopeDialog scope={root} onSaved={vi.fn()} onClose={vi.fn()} />,
    );

    expect(screen.getByRole("radio", { name: "Gray" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Teal" }));
    await user.click(screen.getByRole("button", { name: "Save scope" }));
    await waitFor(() => {
      expect(fake.client.scopes.update.mock.calls[0]?.[0]).toEqual({
        scopeId: root.id,
        name: "General",
        color: "teal",
      });
    });
  });
});

describe("edited failed scope forms", () => {
  it.each(["name", "color"] as const)(
    "discards stale retry values after changing %s",
    async (field) => {
      const user = userEvent.setup();
      fake.client.scopes.update
        .mockRejectedValueOnce(new Error("Unavailable"))
        .mockResolvedValue(root);
      renderWithProviders(
        <ScopeDialog scope={root} onSaved={vi.fn()} onClose={vi.fn()} />,
      );
      await user.click(screen.getByRole("button", { name: "Save scope" }));
      await screen.findByRole("button", { name: "Retry" });
      if (field === "name") {
        await user.clear(screen.getByLabelText("Name"));
        await user.type(screen.getByLabelText("Name"), "Updated");
      } else {
        await user.click(screen.getByRole("radio", { name: "Teal" }));
      }
      expect(
        screen.queryByRole("button", { name: "Retry" }),
      ).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Save scope" }));
      expect(fake.client.scopes.update.mock.calls[1]?.[0]).toMatchObject(
        field === "name" ? { name: "Updated" } : { color: "teal" },
      );
    },
  );
});
