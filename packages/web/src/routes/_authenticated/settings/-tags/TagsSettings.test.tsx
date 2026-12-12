import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { orpc } from "@/lib/orpc";

import { Route } from "../tags";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  listTags: vi.fn(),
  renameTag: vi.fn(),
  deleteTag: vi.fn(),
}));
vi.mock("@/lib/orpc", () => ({
  orpc: createTanstackQueryUtils({ agents: api } as never),
}));

function renderSettings(entry = "/settings/tags") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const root = createRootRoute();
  const auth = createRoute({
    id: "_authenticated",
    getParentRoute: () => root,
  });
  const { validateSearch, component } = Route.options;
  if (!validateSearch || !component)
    throw new Error("Missing tags route configuration");
  const settings = createRoute({
    path: "/settings/tags",
    getParentRoute: () => auth,
    validateSearch,
    component,
  });
  const agents = createRoute({ path: "/agents", getParentRoute: () => root });
  const router = createRouter({
    routeTree: root.addChildren([auth.addChildren([settings]), agents]),
    history: createMemoryHistory({ initialEntries: [entry] }),
  });
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listTags.mockResolvedValue([{ tag: "project:web/shop", count: 12 }]);
});

describe("Settings tags", () => {
  it("restores search, sort and page from the Settings Tags URL", async () => {
    api.listTags.mockResolvedValue([
      { tag: "other", count: 100 },
      ...Array.from({ length: 26 }, (_, index) => ({
        tag: `team-${String(index).padStart(2, "0")}`,
        count: index + 1,
      })),
    ]);
    renderSettings("/settings/tags?q=team&sort=count&dir=desc&page=2");
    expect(await screen.findByText("team-00")).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("searchbox")).toHaveValue("team");
    expect(
      screen.getByRole("columnheader", { name: "Agents" }),
    ).toHaveAttribute("aria-sort", "descending");
  });
  it("searches, sorts and pages the tag list", async () => {
    const user = userEvent.setup();
    api.listTags.mockResolvedValue(
      Array.from({ length: 26 }, (_, i) => ({
        tag: `team-${String(i).padStart(2, "0")}`,
        count: i + 1,
      })),
    );
    renderSettings();
    const search = await screen.findByRole("searchbox", {
      name: "Search tags",
    });
    expect(screen.queryByText("team-25")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Next page" }));
    expect(await screen.findByText("team-25")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Agents" }));
    await user.click(screen.getByRole("button", { name: "Agents" }));
    await waitFor(() => {
      expect(screen.getAllByRole("row")[1]).toHaveTextContent("team-25");
    });
    await user.type(search, "TEAM-01");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("team-01")).toBeInTheDocument();
  });
  it("retries an initial load failure without showing an empty list", async () => {
    const user = userEvent.setup();
    api.listTags.mockRejectedValueOnce(new Error("Unavailable"));
    renderSettings();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Tags could not be loaded.",
    );
    expect(screen.queryByText(/No tags yet/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("project:web/shop")).toBeInTheDocument();
  });
  it("links the total count to active and archived agents with this tag", async () => {
    renderSettings();
    const link = await screen.findByRole("link", {
      name: "View agents tagged project:web/shop: 12",
    });
    const url = new URL((link as HTMLAnchorElement).href);
    expect(link).toHaveTextContent("12");
    expect(url.pathname).toBe("/agents");
    expect(url.searchParams.get("tag")).toBe('["project:web/shop"]');
    expect(url.searchParams.get("show")).toBe("all");
  });
  it("validates the new name, keeps failed edits and refreshes agent queries after rename", async () => {
    const user = userEvent.setup();
    const client = renderSettings();
    const agentsKey = orpc.agents.list.queryKey();
    client.setQueryData(agentsKey, { agents: [], machines: [], activity: [] });
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for project:web/shop",
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Rename tag" }),
    );
    const dialog = within(
      await screen.findByRole("dialog", { name: "Rename project:web/shop" }),
    );
    const input = dialog.getByLabelText("New tag name");
    await user.clear(input);
    await user.type(input, "!");
    await user.click(dialog.getByRole("button", { name: "Rename tag" }));
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(api.renameTag).not.toHaveBeenCalled();
    await user.clear(input);
    await user.type(input, " Team:A ");
    api.renameTag.mockRejectedValueOnce(new Error("Unavailable"));
    await user.click(dialog.getByRole("button", { name: "Rename tag" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent(
      "could not be renamed",
    );
    expect(input).toHaveValue(" Team:A ");
    api.renameTag.mockResolvedValueOnce(undefined);
    api.listTags.mockResolvedValue([{ tag: "team:a", count: 12 }]);
    await user.click(dialog.getByRole("button", { name: "Rename tag" }));
    expect(await screen.findByText("team:a")).toBeInTheDocument();
    expect(api.renameTag.mock.calls[1]?.[0]).toEqual({
      from: "project:web/shop",
      to: "team:a",
    });
    expect(client.getQueryState(agentsKey)?.isInvalidated).toBe(true);
  });
  it.each(["cached", "stale"] as const)(
    "requires explicit confirmation to merge a %s destination",
    async (source) => {
      const user = userEvent.setup();
      if (source === "cached")
        api.listTags.mockResolvedValue([
          { tag: "project:web/shop", count: 12 },
          { tag: "team:a", count: 2 },
        ]);
      else
        api.renameTag.mockRejectedValueOnce(
          new ORPCError("TAG_MERGE_REQUIRED", { defined: true, status: 409 }),
        );
      renderSettings("/settings/tags?q=project");
      await user.click(
        await screen.findByRole("button", {
          name: "Actions for project:web/shop",
        }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Rename tag" }),
      );
      const rename = within(
        await screen.findByRole("dialog", { name: "Rename project:web/shop" }),
      );
      const field = rename.getByLabelText("New tag name");
      await user.clear(field);
      await user.type(field, " Team:A ");
      await user.click(rename.getByRole("button", { name: "Rename tag" }));
      const findMerge = async () =>
        within(
          await screen.findByRole("alertdialog", {
            name: "Merge project:web/shop into team:a?",
          }),
        );
      const confirm = await findMerge();
      expect(confirm.getByText(/cannot be undone/)).toHaveTextContent(
        "including archived agents",
      );
      if (source === "cached") {
        expect(api.renameTag).not.toHaveBeenCalled();
        await user.click(confirm.getByRole("button", { name: "Cancel" }));
        expect(screen.getByLabelText("New tag name")).toHaveValue(" Team:A ");
        expect(api.renameTag).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: "Rename tag" }));
      } else {
        expect(api.renameTag).toHaveBeenCalledTimes(1);
        expect(api.renameTag.mock.calls[0]?.[0]).toEqual({
          from: "project:web/shop",
          to: "team:a",
        });
      }
      api.renameTag.mockResolvedValueOnce(undefined);
      api.listTags.mockResolvedValue([{ tag: "team:a", count: 12 }]);
      await user.click(
        (await findMerge()).getByRole("button", { name: "Merge tags" }),
      );
      expect(await screen.findByText("Tags merged.")).toBeInTheDocument();
      expect(api.renameTag.mock.lastCall?.[0]).toEqual({
        from: "project:web/shop",
        to: "team:a",
        allowMerge: true,
      });
    },
  );
  it("only deletes after confirmation and refetches the list", async () => {
    const user = userEvent.setup();
    renderSettings();
    const openDelete = async () => {
      await user.click(
        await screen.findByRole("button", {
          name: "Actions for project:web/shop",
        }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Delete tag" }),
      );
      return within(
        await screen.findByRole("alertdialog", {
          name: "Delete project:web/shop?",
        }),
      );
    };
    const first = await openDelete();
    expect(first.getByText(/including archived agents/)).toBeInTheDocument();
    await user.click(first.getByRole("button", { name: "Cancel" }));
    expect(api.deleteTag).not.toHaveBeenCalled();
    const second = await openDelete();
    api.listTags.mockResolvedValue([]);
    await user.click(second.getByRole("button", { name: "Delete tag" }));
    expect(await screen.findByText(/No tags yet/)).toBeInTheDocument();
    expect(api.deleteTag.mock.calls[0]?.[0]).toEqual({
      tag: "project:web/shop",
    });
  });
  it("holds refreshed rows in place until Re-sort and returns focus to the table", async () => {
    const user = userEvent.setup();
    api.listTags.mockResolvedValue([
      { tag: "a", count: 1 },
      { tag: "b", count: 2 },
    ]);
    const client = renderSettings("/settings/tags?sort=count&dir=desc");
    expect(await screen.findByText("b")).toBeVisible();
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("b");
    api.listTags.mockResolvedValue([
      { tag: "a", count: 3 },
      { tag: "b", count: 2 },
    ]);
    await client.invalidateQueries({ queryKey: orpc.agents.key() });
    const resort = await screen.findByRole("button", { name: "Re-sort" });
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("b");
    await user.click(resort);
    expect(screen.getAllByRole("row")[1]).toHaveTextContent("a");
    expect(screen.getByRole("table")).toHaveFocus();
  });
  it("retains rows and an open draft when a refresh fails", async () => {
    const user = userEvent.setup();
    const client = renderSettings();
    await user.click(
      await screen.findByRole("button", {
        name: "Actions for project:web/shop",
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Rename tag" }),
    );
    const input = await screen.findByLabelText("New tag name");
    await user.clear(input);
    await user.type(input, "new");
    api.listTags.mockRejectedValueOnce(new Error("Unavailable"));
    await client.invalidateQueries({ queryKey: orpc.agents.key() });
    expect(
      await screen.findByText("Tags could not be refreshed."),
    ).toBeInTheDocument();
    expect(input).toHaveValue("new");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.getByRole("link", { name: /View agents tagged/ }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => {
      expect(
        screen.queryByText("Tags could not be refreshed."),
      ).not.toBeInTheDocument();
    });
  });
});
