import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { MemoryEntryDto } from "@/definitions/memory.defn";
import type { ScopeDto } from "@/definitions/scope.defn";

const fake = vi.hoisted(() => ({
  client: {
    memory: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
    scopes: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => (
    <a href="/agents">{children}</a>
  ),
}));

const { MemoryPage } = await import("./MemoryPage");

const root: ScopeDto = {
  id: "1f9619ff-8b86-4011-b42d-00c04fc964ff",
  parentId: null,
  slug: "organization",
  name: "Organization",
  instructions: "",
  color: "gray",
  defaultAgentId: null,
  createdAt: new Date(0),
};
const team: ScopeDto = {
  ...root,
  id: "2f9619ff-8b86-4011-b42d-00c04fc964ff",
  parentId: root.id,
  slug: "web",
  name: "Web",
};

const preference: MemoryEntryDto = {
  id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  scopeId: root.id,
  category: "preference",
  content: "Ann likes short answers.",
  createdBy: { type: "user", userId: "user-1", name: "Ann" },
  updatedBy: { type: "user", userId: "user-1", name: "Ann" },
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
const lesson: MemoryEntryDto = {
  ...preference,
  id: "7f9619ff-8b86-4011-b42d-00c04fc964ff",
  category: "lesson",
  scopeId: team.id,
  content: "The VM needs HVF.",
  updatedBy: {
    type: "agent",
    agentId: "8f9619ff-8b86-4011-b42d-00c04fc964ff",
    name: "Web Dev",
  },
};

function renderPage(
  props: Partial<Parameters<typeof MemoryPage>[0]> = {},
): ReturnType<typeof render> {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <MemoryPage
          query=""
          category={undefined}
          scope={undefined}
          onSearch={() => {}}
          {...props}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

describe("MemoryPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.scopes.list.mockResolvedValue({ scopes: [root, team] });
  });

  it("lists entries by category with their writer", async () => {
    fake.client.memory.list.mockResolvedValue({
      entries: [lesson, preference],
      hasMore: false,
    });
    renderPage();

    const preferences = await screen.findByRole("region", {
      name: "Preferences",
    });
    expect(
      within(preferences).getByText("Ann likes short answers."),
    ).toBeVisible();
    const lessons = screen.getByRole("region", { name: "Lessons" });
    expect(within(lessons).getByText("The VM needs HVF.")).toBeVisible();
    expect(
      within(lessons).getByRole("link", { name: "Web Dev" }),
    ).toBeVisible();
    expect(within(lessons).getByRole("link", { name: "Web" })).toBeVisible();
    expect(
      within(preferences).getByRole("link", { name: "Organization" }),
    ).toBeVisible();
  });

  it("filters by scope", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage({ scope: "web", onSearch });

    await vi.waitFor(() => {
      expect(fake.client.memory.list).toHaveBeenCalledWith(
        { scopeId: team.id },
        expect.anything(),
      );
    });
    const scope = screen.getByLabelText("Scope");
    expect(scope).toHaveTextContent("Web");
    await chooseOption(user, scope, "All scopes");
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      category: undefined,
      scope: undefined,
    });
    await chooseOption(user, scope, "Organization");
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      category: undefined,
      scope: "organization",
    });
  });

  it("says when the scope of the link does not exist", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage({ scope: "gone", onSearch });

    expect(
      await screen.findByText("No scope has the slug gone."),
    ).toBeVisible();
    expect(fake.client.memory.list).not.toHaveBeenCalled();
    const filter = screen.getByLabelText("Scope");
    expect(filter).toHaveTextContent("Unknown scope gone");
    await chooseOption(user, filter, "All scopes");
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      category: undefined,
      scope: undefined,
    });
    onSearch.mockClear();
    await user.click(screen.getByRole("button", { name: "Show all entries" }));
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      category: undefined,
      scope: undefined,
    });
  });

  it("reports scopes that could not be loaded", async () => {
    fake.client.scopes.list.mockRejectedValue(new Error("offline"));
    fake.client.memory.list.mockResolvedValue({
      entries: [preference],
      hasMore: false,
    });
    renderPage();

    expect(
      await screen.findByText(
        "The scopes could not be loaded. Reload the page.",
      ),
    ).toBeVisible();
    expect(await screen.findByText("Ann likes short answers.")).toBeVisible();
    expect(screen.queryByText(/Scope/, { selector: "p" })).toBeNull();
    expect(screen.getByRole("button", { name: "Edit entry" })).toBeDisabled();
  });

  it("asks for another scope when the chosen one was deleted", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    fake.client.memory.create.mockRejectedValue(
      new ORPCError("SCOPE_NOT_FOUND", { defined: true }),
    );
    renderPage({ scope: "web" });

    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Text"), "Use HVF.");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));

    const scope = within(dialog).getByLabelText("Scope");
    expect(
      await within(dialog).findByText(
        "Someone deleted this scope. Choose another.",
      ),
    ).toBeVisible();
    expect(scope).toHaveAttribute("aria-invalid", "true");
    expect(scope).toHaveAccessibleDescription(
      "Someone deleted this scope. Choose another.",
    );
    expect(scope).toHaveFocus();
    await chooseOption(user, scope, "Organization");
    expect(
      within(dialog).queryByText("Someone deleted this scope. Choose another."),
    ).toBeNull();
  });

  it("adds an entry to the filtered scope", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    fake.client.memory.create.mockResolvedValue(lesson);
    renderPage({ scope: "web" });

    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Scope")).toHaveTextContent("Web");
    await user.type(within(dialog).getByLabelText("Text"), "Use HVF.");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    expect(fake.client.memory.create).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: team.id, content: "Use HVF." }),
      expect.anything(),
    );
  });

  it("moves an entry to another scope", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({
      entries: [preference],
      hasMore: false,
    });
    fake.client.memory.update.mockResolvedValue({
      ...preference,
      scopeId: team.id,
    });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Edit entry" }));
    const dialog = screen.getByRole("dialog");
    const scope = within(dialog).getByLabelText("Scope");
    expect(scope).toHaveTextContent("Organization");
    await chooseOption(user, scope, "Web");
    await user.click(
      within(dialog).getByRole("button", { name: "Save entry" }),
    );
    expect(fake.client.memory.update).toHaveBeenCalledWith(
      expect.objectContaining({ entryId: preference.id, scopeId: team.id }),
      expect.anything(),
    );
  });

  it("says when only the newest entries show", async () => {
    fake.client.memory.list.mockResolvedValue({
      entries: [preference],
      hasMore: true,
    });
    renderPage();

    expect(
      await screen.findByText(/Only the newest 1 entries show/),
    ).toBeVisible();
  });

  it("treats an entry that is already gone as deleted", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({
      entries: [preference],
      hasMore: false,
    });
    fake.client.memory.remove.mockRejectedValue(
      new ORPCError("MEMORY_ENTRY_NOT_FOUND", { defined: true }),
    );
    renderPage();

    await user.click(
      await screen.findByRole("button", { name: "Delete entry" }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete entry",
      }),
    );
    await vi.waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
  });

  it("explains an empty memory", async () => {
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage();

    expect(await screen.findByText(/No memory yet/)).toBeVisible();
  });

  it("searches with the query and category", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage({ query: "vm", category: "lesson", onSearch });

    expect(
      await screen.findByText("No entries match this search."),
    ).toBeVisible();
    expect(fake.client.memory.list).toHaveBeenCalledWith(
      { query: "vm", category: "lesson" },
      expect.anything(),
    );
    await user.clear(screen.getByRole("searchbox", { name: "Search" }));
    await user.type(screen.getByRole("searchbox", { name: "Search" }), " hvf ");
    await user.click(screen.getByRole("button", { name: "Search memory" }));
    expect(onSearch).toHaveBeenCalledWith({
      query: "hvf",
      category: "lesson",
      scope: undefined,
    });
  });

  it("filters by category", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage({ onSearch });

    const category = screen.getByLabelText("Category");
    expect(category).toHaveTextContent("All categories");
    await chooseOption(user, category, "Lesson");
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      category: "lesson",
      scope: undefined,
    });
  });

  it("clears the category filter", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage({ category: "lesson", onSearch });

    await chooseOption(
      user,
      screen.getByLabelText("Category"),
      "All categories",
    );
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      category: undefined,
      scope: undefined,
    });
  });

  it("shows the query of the URL after Back", () => {
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const page = (query: string) => (
      <QueryClientProvider client={queryClient}>
        <ComponentTestingProvider>
          <MemoryPage
            query={query}
            category={undefined}
            scope={undefined}
            onSearch={() => {}}
          />
        </ComponentTestingProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(page("vm"));
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("vm");

    rerender(page(""));
    expect(screen.getByRole("searchbox", { name: "Search" })).toHaveValue("");
  });

  it("adds an entry", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    fake.client.memory.create.mockResolvedValue(preference);
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    expect(
      within(dialog).getByText("Enter the text of the entry."),
    ).toBeVisible();
    expect(fake.client.memory.create).not.toHaveBeenCalled();

    await chooseOption(
      user,
      within(dialog).getByLabelText("Category"),
      "Preference",
    );
    await user.type(
      within(dialog).getByLabelText("Text"),
      "Ann likes short answers.",
    );
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    expect(fake.client.memory.create).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "preference",
        content: "Ann likes short answers.",
      }),
      expect.anything(),
    );
  });

  it("sends a new ID when the text changes after a failed add", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    fake.client.memory.create
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(preference);
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const dialog = screen.getByRole("dialog");
    const text = within(dialog).getByLabelText("Text");
    await user.type(text, "First");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    await within(dialog).findByText("The entry could not be saved. Try again.");
    await user.type(text, " and second");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));

    const calls = fake.client.memory.create.mock.calls as [
      { id: string; content: string },
    ][];
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[0].content).toBe("First and second");
    expect(calls[1]?.[0].id).not.toBe(calls[0]?.[0].id);
  });

  it("keeps the text when the edited entry was deleted", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({
      entries: [preference],
      hasMore: false,
    });
    fake.client.memory.update.mockRejectedValue(
      new ORPCError("MEMORY_ENTRY_NOT_FOUND", { defined: true }),
    );
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Edit entry" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Text"), " Always.");
    await user.click(
      within(dialog).getByRole("button", { name: "Save entry" }),
    );

    expect(
      await within(dialog).findByText(/Someone deleted this entry/),
    ).toBeVisible();
    expect(within(dialog).getByLabelText("Text")).toHaveValue(
      "Ann likes short answers. Always.",
    );
    await vi.waitFor(() => {
      expect(fake.client.memory.list).toHaveBeenCalledTimes(2);
    });
  });

  it("edits and deletes an entry", async () => {
    const user = userEvent.setup();
    fake.client.memory.list.mockResolvedValue({
      entries: [preference],
      hasMore: false,
    });
    fake.client.memory.update.mockResolvedValue(preference);
    fake.client.memory.remove.mockResolvedValue({ entryId: preference.id });
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Edit entry" }));
    const dialog = screen.getByRole("dialog");
    const text = within(dialog).getByLabelText("Text");
    await user.clear(text);
    await user.type(text, "Ann likes very short answers.");
    await user.click(
      within(dialog).getByRole("button", { name: "Save entry" }),
    );
    expect(fake.client.memory.update).toHaveBeenCalledWith(
      {
        entryId: preference.id,
        category: "preference",
        content: "Ann likes very short answers.",
      },
      expect.anything(),
    );

    await user.click(screen.getByRole("button", { name: "Delete entry" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete entry",
      }),
    );
    expect(fake.client.memory.remove).toHaveBeenCalledWith(
      { entryId: preference.id },
      expect.anything(),
    );
  });
});
