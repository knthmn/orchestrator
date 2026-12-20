import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { IntegrationObjectDto } from "@/definitions/integration.defn";

const fake = vi.hoisted(() => ({
  client: {
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
    integrations: { objects: vi.fn(), removeObject: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    params,
  }: {
    children: ReactNode;
    params: { agentId: string };
  }) => <a href={`/agents/${params.agentId}`}>{children}</a>,
}));

mockElementSize();

const { ObjectOwners } = await import("./ObjectOwners");

const WEB = "00000000-0000-4000-8000-000000000001";
const API = "00000000-0000-4000-8000-000000000002";

function row(
  objectRef: string,
  overrides: Partial<IntegrationObjectDto> = {},
): IntegrationObjectDto {
  return {
    objectRef,
    owner: {
      id: "00000000-0000-4000-8000-0000000000a1",
      name: "Web Dev",
      kind: "build",
      scopeId: WEB,
      archived: false,
    },
    skipped: false,
    ownedAt: new Date("2026-12-17T10:00:00Z"),
    ...overrides,
  };
}

function renderOwners() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ObjectOwners integrationId="i1" />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("ObjectOwners", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.agents.list.mockResolvedValue({
      agents: [
        row("one").owner,
        {
          ...row("two").owner,
          id: "00000000-0000-4000-8000-0000000000a2",
          name: "Web Dev",
          scopeId: API,
        },
      ],
    });
    fake.client.scopes.list.mockResolvedValue({
      scopes: [
        { id: WEB, slug: "web", name: "Web", color: "gray" },
        { id: API, slug: "api", name: "Api", color: "gray" },
      ],
    });
  });

  it("says when no object has an owner", async () => {
    fake.client.integrations.objects.mockResolvedValue({
      objects: [],
      total: 0,
    });
    renderOwners();
    expect(await screen.findByText("No owners.")).toBeVisible();
    expect(screen.getByText("Events wake the event agent.")).toBeVisible();
  });

  it("lists owners, marks skipped ones, searches, filters, pages and removes an owner", async () => {
    const user = userEvent.setup();
    fake.client.integrations.objects.mockResolvedValue({
      objects: [
        row("acme/web#412"),
        row("acme/web-docs", {
          owner: {
            id: "00000000-0000-4000-8000-0000000000a2",
            name: "Api Dev",
            kind: "build",
            scopeId: API,
            archived: false,
          },
          skipped: true,
        }),
      ],
      total: 30,
    });
    fake.client.integrations.removeObject.mockResolvedValue(undefined);
    renderOwners();

    const table = await screen.findByRole("table", { name: "Object owners" });
    expect(within(table).getByText("acme/web#412")).toBeVisible();
    expect(within(table).getByText("No grant, skipped")).toBeVisible();
    expect(
      (await within(table).findByTitle("Web Dev in Api")).closest("a"),
    ).toHaveTextContent("No grant, skipped");
    expect(within(table).getByTitle("Web Dev in Web")).toBeVisible();

    await user.type(screen.getByLabelText("Search objects"), "docs");
    await waitFor(() => {
      expect(fake.client.integrations.objects).toHaveBeenLastCalledWith(
        { integrationId: "i1", page: 1, search: "docs", scopeIds: [] },
        expect.anything(),
      );
    });
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => {
      expect(fake.client.integrations.objects).toHaveBeenLastCalledWith(
        { integrationId: "i1", page: 2, search: "docs", scopeIds: [] },
        expect.anything(),
      );
    });

    await user.click(
      within(table).getByRole("button", { name: "Actions for acme/web-docs" }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Remove owner" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Remove the owner of acme/web-docs?",
    });
    expect(dialog).toHaveTextContent("Web Dev in Api stops receiving");
    expect(fake.client.integrations.removeObject).not.toHaveBeenCalled();
    await user.click(
      within(dialog).getByRole("button", { name: "Remove owner" }),
    );
    await waitFor(() => {
      expect(fake.client.integrations.removeObject).toHaveBeenCalledWith(
        { integrationId: "i1", objectRef: "acme/web-docs" },
        expect.anything(),
      );
    });
  });
});
