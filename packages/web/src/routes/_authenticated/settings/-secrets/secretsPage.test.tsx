import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { ScopeDto } from "@/definitions/scope.defn";
import type { SecretDto } from "@/definitions/secret.defn";

const fake = vi.hoisted(() => ({
  search: {} as { q?: string; page?: number; sort?: string; dir?: string },
  navigate: vi.fn(),
  client: {
    secrets: { list: vi.fn(), previewReach: vi.fn(), update: vi.fn() },
    agents: { list: vi.fn() },
    scopes: { list: vi.fn() },
    triggers: { list: vi.fn() },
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
const { Route } = await import("../secrets");
const { orpc } = await import("@/lib/orpc");
const SecretsPage = Route.options.component as ComponentType;
const scope: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000001",
  parentId: null,
  slug: "organization",
  name: "Organization",
  color: "gray",
  instructions: "",
  defaultAgentId: null,
  createdAt: new Date(),
};
const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000002",
  scopeId: scope.id,
  key: "repo-read",
  description: "Repository review access",
  includeChildScopes: true,
  reachChangedAt: null,
  reachChangedBy: null,
  valueSetAt: null,
  agentIds: [],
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
  fake.client.triggers.list.mockReset().mockResolvedValue({ triggers: [] });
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
  const search = screen.getByRole("searchbox", { name: "Search raw secrets" });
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
    screen.getByRole("searchbox", { name: "Search raw secrets" }),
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

it("requires a current recipient preview before applying eligibility", async () => {
  const user = userEvent.setup();
  const child = {
    ...scope,
    id: "build",
    slug: "build",
    name: "Build",
    parentId: scope.id,
  };
  const docs = { ...child, id: "docs", slug: "docs", name: "Docs" };
  fake.client.scopes.list.mockResolvedValue({ scopes: [scope, child, docs] });
  fake.client.agents.list.mockResolvedValue({
    agents: [
      { id: "publisher", name: "Build publisher", scopeId: child.id },
      { id: "editor", name: "Release editor", scopeId: scope.id },
    ],
  });
  fake.client.secrets.list.mockResolvedValue({
    secrets: [
      {
        ...secret,
        agentIds: ["publisher", "editor"],
        grants: [
          {
            id: "passed",
            agentId: "editor",
            delegated: true,
            grantedByAgentId: "publisher",
          },
          {
            id: "independent",
            agentId: "editor",
            delegated: false,
            grantedByAgentId: null,
          },
        ],
      },
    ],
  });
  const preview = {
    previewToken: "first-preview",
    eligibleScopeIds: [scope.id],
    gainedScopeIds: [],
    lostScopeIds: [child.id, docs.id],
    shadowedScopeIds: [docs.id],
    lostAgentIds: ["publisher"],
    retainedAgentIds: ["editor"],
    gainedAgentIds: [],
    lostTriggers: [{ id: "publish", name: "Publish docs", scopeId: docs.id }],
    retainedTriggers: [],
  };
  fake.client.secrets.previewReach.mockReset().mockResolvedValue(preview);
  fake.client.secrets.update
    .mockReset()
    .mockRejectedValueOnce(
      new ORPCError("STALE_PREVIEW", { defined: true, status: 409 }),
    )
    .mockResolvedValue(secret);
  show();
  (
    await screen.findByRole("button", { name: "Actions for repo-read" })
  ).focus();
  await user.keyboard("{Enter}");
  await user.click(
    await screen.findByRole("menuitem", { name: "Edit grant eligibility" }),
  );
  expect(
    screen.getByRole("button", { name: "Save eligibility" }),
  ).toBeDisabled();
  await chooseOption(
    user,
    screen.getByLabelText("Allow grants in"),
    "This scope only",
  );
  const confirm = await screen.findByRole("button", {
    name: "Remove 2 grants",
  });
  expect(await screen.findByText("Build publisher")).toBeVisible();
  expect(screen.getByText("Trigger in Docs: Grant removed")).toBeVisible();
  expect(
    screen.getByText(
      "Agent in Organization: Keeps an independent grant; a passed-on grant is removed",
    ),
  ).toBeVisible();
  expect(
    screen.getByText("Scopes shadowed by a nearer secret with this key"),
  ).toBeVisible();
  expect(
    screen.getByText(
      "Allowing child scopes again will not restore removed grants.",
    ),
  ).toBeVisible();
  expect(fake.client.secrets.update).not.toHaveBeenCalled();
  await user.click(confirm);
  expect(await screen.findByRole("alert")).toHaveTextContent("Access changed");
  expect(confirm).toBeDisabled();
  fake.client.secrets.previewReach.mockResolvedValue({
    ...preview,
    lostTriggers: [],
    previewToken: "updated-preview",
  });
  await user.click(screen.getByRole("button", { name: "Retry" }));
  const updated = await screen.findByRole("button", { name: "Remove 1 grant" });
  expect(fake.client.secrets.update).toHaveBeenCalledTimes(1);
  await user.click(updated);
  expect(fake.client.secrets.update.mock.calls[1]?.[0]).toEqual({
    secretId: secret.id,
    includeChildScopes: false,
    previewToken: "updated-preview",
  });
});
