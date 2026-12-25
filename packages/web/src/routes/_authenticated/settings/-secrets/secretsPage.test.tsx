import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";

const fake = vi.hoisted(() => ({
  search: {} as {
    q?: string;
    page?: number;
    sort?: string;
    dir?: string;
    scope?: string[];
  },
  navigate: vi.fn(),
  client: {
    secrets: { list: vi.fn(), update: vi.fn() },
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
  },
}));
vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => fake.search,
    useNavigate: () => fake.navigate,
  }),
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
const { Route } = await import("../secrets/index");
const { orpc } = await import("@/lib/orpc");
const SecretsPage = Route.options.component as ComponentType;
const scope: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "general",
  name: "General",
  color: "gray",
  instructions: "",
  trustPolicy: "",
  createdAt: new Date(),
};
const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000002",
  key: "repo-read",
  description: "Repository review access",
  declaredBy: null,
  valueSetAt: null,
  grants: [],
  triggerNames: [],
  createdAt: new Date(),
};

beforeEach(() => {
  fake.search = {};
  fake.navigate.mockReset();
  fake.client.secrets.list.mockReset().mockResolvedValue({ secrets: [secret] });
  fake.client.agents.list.mockReset().mockResolvedValue({ agents: [] });
  fake.client.scopes.list.mockReset().mockResolvedValue({ scopes: [scope] });
});

function show() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <SecretsPage />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

it("keeps cached rows and search focus when refresh fails", async () => {
  const queryClient = show();
  const user = userEvent.setup();
  expect(await screen.findByText("repo-read")).toBeVisible();
  const search = screen.getByRole("searchbox", { name: "Search secrets" });
  await user.click(search);
  fake.client.secrets.list.mockRejectedValue(new Error("offline"));
  await act(async () => {
    await queryClient.invalidateQueries({
      queryKey: orpc.secrets.list.queryKey(),
    });
  });
  expect(
    await screen.findByText("The secrets could not be refreshed."),
  ).toBeVisible();
  expect(screen.getByText("repo-read")).toBeVisible();
  expect(search).toHaveFocus();
  expect(screen.getByRole("button", { name: "New secret" })).not.toBeDisabled();
});

it("shows the current name and scope of the archived agent who declared a secret", async () => {
  const id = "00000000-0000-4000-8000-0000000000a1";
  fake.client.agents.list.mockResolvedValue({
    agents: [{ id, name: "Dev", scopeId: scope.id, archivedAt: new Date(0) }],
  });
  fake.client.secrets.list.mockResolvedValue({
    secrets: [
      {
        ...secret,
        description: "",
        declaredBy: { kind: "agent", id, name: "Previous" },
      },
    ],
  });
  show();
  expect(await screen.findByText(/Declared by/)).toHaveTextContent(
    "Declared by Dev @ General",
  );
});

it("offers Retry for an initial load failure", async () => {
  fake.client.secrets.list.mockRejectedValue(new Error("offline"));
  show();
  expect(
    await screen.findByText("The secrets could not be loaded."),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  expect(screen.queryByText("repo-read")).not.toBeInTheDocument();
});

it("clears a filtered no-results view without changing stored secrets", async () => {
  fake.search = { q: "unmatched" };
  const user = userEvent.setup();
  show();
  expect(await screen.findByText("No matching secrets")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(fake.navigate).toHaveBeenCalledWith({ search: {} });
  expect(
    screen.getByRole("searchbox", { name: "Search secrets" }),
  ).toHaveFocus();
});

it("uses URL sort and pagination for the raw inventory", async () => {
  fake.search = { page: 2, sort: "key", dir: "desc" };
  fake.client.secrets.list.mockResolvedValue({
    secrets: Array.from({ length: 21 }, (_, i) => ({
      ...secret,
      id: String(i),
      key: `record-${String(i).padStart(2, "0")}`,
    })),
  });
  const user = userEvent.setup();
  show();
  expect(await screen.findByText("record-00")).toBeVisible();
  expect(screen.queryByText("record-20")).not.toBeInTheDocument();
  expect(screen.getByText("21–21 of 21")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Previous page" }));
  expect(fake.navigate).toHaveBeenCalledWith({
    search: { ...fake.search, page: 1 },
  });
  await user.click(screen.getByRole("button", { name: "Secret" }));
  expect(fake.navigate).toHaveBeenCalledWith({
    search: { page: undefined, sort: "key", dir: "asc" },
  });
});

it("shows who can use each secret and filters by recipient", async () => {
  fake.client.secrets.list.mockResolvedValue({
    secrets: [
      secret,
      {
        ...secret,
        id: "00000000-0000-4000-8000-000000000003",
        key: "web-token",
        grants: [
          {
            id: "00000000-0000-4000-8000-000000000004",
            recipient: { kind: "scope", id: scope.id, name: "General" },
            isWebhook: false,
            agentCount: 2,
            grantedBy: { kind: "person", id: "user-1", name: "Kent" },
            grantedAt: new Date(),
          },
        ],
      },
    ],
  });
  show();
  expect(await screen.findByText("Nobody")).toBeVisible();
  expect(screen.getAllByText("General").length).toBeGreaterThan(0);

  fake.search = { scope: ["general"] };
  show();
  expect((await screen.findAllByText("web-token")).length).toBeGreaterThan(0);
});
