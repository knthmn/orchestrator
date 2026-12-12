import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  render,
  renderHook,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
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

vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { dismiss: vi.fn(), error: vi.fn() }),
}));

const { MemoryPage } = await import("./MemoryPage");
const { useMemoryDelete, MEMORY_UNDO_DELAY } =
  await import("./useMemoryDelete");

const root: ScopeDto = {
  id: "1f9619ff-8b86-4011-b42d-00c04fc964ff",
  parentId: null,
  slug: "organization",
  name: "Organization",
  color: "gray",
  instructions: "",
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
  mockElementSize();
  beforeEach(() => {
    vi.resetAllMocks();
    fake.client.scopes.list.mockResolvedValue({ scopes: [root, team] });
    fake.client.memory.list.mockResolvedValue({
      entries: [preference, lesson],
      hasMore: false,
    });
  });

  async function menu(
    user: ReturnType<typeof userEvent.setup>,
    action: string,
  ) {
    const [trigger] = await screen.findAllByRole("button", {
      name: "Entry actions",
    });
    if (trigger === undefined) throw new Error("Missing entry actions");
    trigger.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: action }));
  }

  it("shows content, scope, category, last author type and accessible exact time", async () => {
    renderPage();
    const entry = await screen.findByRole("article", {
      name: preference.content,
    });
    expect(
      within(entry).getByRole("link", { name: "Organization" }),
    ).toBeVisible();
    expect(within(entry).getByText("Preference")).toBeVisible();
    expect(within(entry).getByText("Ann", { exact: true })).toBeVisible();
    expect(within(entry).getByText("(person)")).toBeVisible();
    expect(entry.querySelector("time")).toHaveAttribute(
      "datetime",
      preference.updatedAt.toISOString(),
    );
    expect(entry.querySelector("[aria-description]")).not.toBeNull();
    expect(screen.getByRole("link", { name: "Web Dev" })).toBeVisible();
    expect(screen.getByText("(agent)")).toBeVisible();
  });

  it("shows Person for a blank person name", async () => {
    fake.client.memory.list.mockResolvedValue({
      entries: [
        {
          ...preference,
          updatedBy: { type: "user", userId: "new-user", name: " " },
        },
      ],
      hasMore: false,
    });
    renderPage();
    expect(await screen.findByText("Person")).toBeVisible();
  });

  it("searches as text changes and restores URL text", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    renderPage({ query: "vm", category: "lesson", onSearch });
    await screen.findByText(preference.content);
    expect(fake.client.memory.list).toHaveBeenCalledWith(
      { query: "vm", category: "lesson", sort: "date", offset: 0 },
      expect.anything(),
    );
    await user.type(
      screen.getByRole("searchbox", { name: "Search memory" }),
      "s",
    );
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "vms",
      category: "lesson",
      scope: undefined,
      sort: "date",
    });
  });

  it("filters by scope and category and changes sort", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    renderPage({ scope: "web", onSearch });
    await screen.findByText(preference.content);
    expect(fake.client.memory.list).toHaveBeenCalledWith(
      { scopeId: team.id, sort: "date", offset: 0 },
      expect.anything(),
    );
    await chooseOption(
      user,
      screen.getByRole("combobox", { name: /Scope/ }),
      "Organization",
    );
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      scope: "organization",
      category: undefined,
      sort: "date",
    });
    await chooseOption(
      user,
      screen.getByRole("combobox", { name: /Category/ }),
      "Lesson",
    );
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      scope: "web",
      category: "lesson",
      sort: "date",
    });
    await chooseOption(
      user,
      screen.getByRole("combobox", { name: /Sort/ }),
      "Scope",
    );
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      scope: "web",
      category: undefined,
      sort: "scope",
    });
  });

  it("does not query all entries for an unknown scope", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    renderPage({ scope: "gone", onSearch });
    expect(
      await screen.findByText("No scope has the slug gone."),
    ).toBeVisible();
    expect(fake.client.memory.list).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Show all entries" }));
    expect(onSearch).toHaveBeenLastCalledWith({
      query: "",
      scope: undefined,
      category: undefined,
      sort: "date",
    });
  });

  it("shows Retry for failed loads and preserves rows when scopes fail", async () => {
    const user = userEvent.setup();
    fake.client.scopes.list.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    expect(
      await screen.findByText("The scopes could not be loaded."),
    ).toBeVisible();
    expect(await screen.findByText(preference.content)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await vi.waitFor(() => {
      expect(screen.queryByText("The scopes could not be loaded.")).toBeNull();
    });
  });

  it("loads more pages without dropping earlier rows", async () => {
    const user = userEvent.setup();
    fake.client.memory.list
      .mockResolvedValueOnce({ entries: [preference], hasMore: true })
      .mockResolvedValueOnce({ entries: [lesson], hasMore: false });
    renderPage();
    await user.click(
      await screen.findByRole("button", { name: "Load more entries" }),
    );
    expect(await screen.findByText(lesson.content)).toBeVisible();
    expect(screen.getByText(preference.content)).toBeVisible();
    expect(fake.client.memory.list).toHaveBeenLastCalledWith(
      { sort: "date", offset: 50 },
      expect.anything(),
    );
  });

  it("automatically loads the next page when the sentinel intersects", async () => {
    let observe: IntersectionObserverCallback | undefined;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          observe = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    fake.client.memory.list
      .mockResolvedValueOnce({ entries: [preference], hasMore: true })
      .mockResolvedValueOnce({ entries: [lesson], hasMore: false });
    try {
      renderPage();
      await screen.findByText(preference.content);
      await vi.waitFor(() => {
        expect(observe).toBeDefined();
      });
      act(() => {
        observe?.(
          [{ isIntersecting: true } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      });
      expect(await screen.findByText(lesson.content)).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("adds an entry to the selected scope and validates content", async () => {
    const user = userEvent.setup();
    fake.client.memory.create.mockResolvedValue(lesson);
    renderPage({ scope: "web" });
    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByLabelText("Scope")).toHaveTextContent("Web");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    expect(
      within(dialog).getByText("Enter the text of the entry."),
    ).toBeVisible();
    await user.type(within(dialog).getByLabelText("Text"), "Use HVF.");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    expect(fake.client.memory.create).toHaveBeenCalledWith(
      expect.objectContaining({ scopeId: team.id, content: "Use HVF." }),
      expect.anything(),
    );
  });

  it("focuses the searchable scope picker when the selected scope was deleted", async () => {
    const user = userEvent.setup();
    fake.client.memory.create.mockRejectedValue(
      new ORPCError("SCOPE_NOT_FOUND", { defined: true }),
    );
    renderPage({ scope: "web" });
    await user.click(await screen.findByRole("button", { name: "Add entry" }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Text"), "Use HVF.");
    await user.click(within(dialog).getByRole("button", { name: "Add entry" }));
    expect(
      await within(dialog).findByText(
        "Someone deleted this scope. Choose another.",
      ),
    ).toBeVisible();
    const picker = within(dialog).getByLabelText("Scope");
    expect(picker).toHaveFocus();
    expect(picker).toHaveAttribute("aria-invalid", "true");
    expect(picker).toHaveAccessibleDescription(
      "Someone deleted this scope. Choose another.",
    );
    await chooseOption(user, picker, "Organization");
    expect(
      within(dialog).queryByText("Someone deleted this scope. Choose another."),
    ).toBeNull();
  });

  it("moves an entry through its actions menu", async () => {
    const user = userEvent.setup();
    fake.client.memory.update.mockResolvedValue({
      ...preference,
      scopeId: team.id,
    });
    renderPage();
    await menu(user, "Edit entry");
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByLabelText("Scope"));
    await user.click(await screen.findByRole("option", { name: /^Web/ }));
    await user.click(
      within(dialog).getByRole("button", { name: "Save entry" }),
    );
    expect(fake.client.memory.update).toHaveBeenCalledWith(
      expect.objectContaining({ entryId: preference.id, scopeId: team.id }),
      expect.anything(),
    );
  });

  it("preserves edits if another writer deleted the entry", async () => {
    const user = userEvent.setup();
    fake.client.memory.update.mockRejectedValue(
      new ORPCError("MEMORY_ENTRY_NOT_FOUND", { defined: true }),
    );
    renderPage();
    await menu(user, "Edit entry");
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText("Text"), " Always.");
    await user.click(
      within(dialog).getByRole("button", { name: "Save entry" }),
    );
    expect(
      await within(dialog).findByText(/Someone deleted this entry/),
    ).toBeVisible();
    expect(within(dialog).getByLabelText("Text")).toHaveValue(
      preference.content + " Always.",
    );
  });

  it("undoes deletion without changing original metadata", async () => {
    const user = userEvent.setup();
    renderPage();
    await menu(user, "Delete entry");
    expect(screen.queryByText(preference.content)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText(preference.content)).toBeVisible();
    expect(fake.client.memory.remove).not.toHaveBeenCalled();
    expect(fake.client.memory.create).not.toHaveBeenCalled();
  });

  it("restores the URL query after Back", () => {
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
    expect(
      screen.getByRole("searchbox", { name: "Search memory" }),
    ).toHaveValue("vm");
    rerender(page(""));
    expect(
      screen.getByRole("searchbox", { name: "Search memory" }),
    ).toHaveValue("");
  });

  it("keeps earlier entries and offers Retry after a page fails", async () => {
    const user = userEvent.setup();
    fake.client.memory.list
      .mockResolvedValueOnce({ entries: [preference], hasMore: true })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ entries: [lesson], hasMore: false });
    renderPage();
    await user.click(
      await screen.findByRole("button", { name: "Load more entries" }),
    );
    expect(
      await screen.findByText("More entries could not be loaded."),
    ).toBeVisible();
    expect(screen.getByText(preference.content)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText(lesson.content)).toBeVisible();
  });

  it("offers a clear action for no matches", async () => {
    fake.client.memory.list.mockResolvedValue({ entries: [], hasMore: false });
    renderPage({ query: "missing" });
    expect(
      await screen.findByText("No entries match this search."),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Show all entries" }),
    ).toBeVisible();
  });
});

const undoEntry: MemoryEntryDto = {
  id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
  scopeId: "1f9619ff-8b86-4011-b42d-00c04fc964ff",
  category: "fact",
  content: "Preserve authors and times on Undo.",
  createdBy: null,
  updatedBy: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};
function setupDelete() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ComponentTestingProvider>{children}</ComponentTestingProvider>
    </QueryClientProvider>
  );
  return { ...renderHook(useMemoryDelete, { wrapper }), client, wrapper };
}

describe("memory delete undo", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fake.client.memory.remove
      .mockReset()
      .mockResolvedValue({ entryId: undoEntry.id });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("waits for Undo window before deleting exactly once", async () => {
    const { result } = setupDelete();
    act(() => {
      result.current.schedule(undoEntry);
      result.current.schedule(undoEntry);
    });
    expect(fake.client.memory.remove).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MEMORY_UNDO_DELAY + 10);
    });
    expect(fake.client.memory.remove).toHaveBeenCalledExactlyOnceWith({
      entryId: undoEntry.id,
    });
    expect(result.current.deletions).toEqual([]);
  });

  it("cancels without a server write and a second deletion has its own full window", async () => {
    const { result } = setupDelete();
    act(() => {
      result.current.schedule(undoEntry);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    act(() => {
      result.current.undo(undoEntry.id);
      result.current.schedule(undoEntry);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(fake.client.memory.remove).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(fake.client.memory.remove).toHaveBeenCalledOnce();
  });

  it("survives route unmount and shares pending deletion with a remounted page", async () => {
    const first = setupDelete();
    act(() => {
      first.result.current.schedule(undoEntry);
    });
    first.unmount();
    const second = renderHook(useMemoryDelete, { wrapper: first.wrapper });
    expect(
      second.result.current.deletions.map((item) => item.entry.id),
    ).toEqual([undoEntry.id]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MEMORY_UNDO_DELAY + 10);
    });
    expect(fake.client.memory.remove).toHaveBeenCalledOnce();
    expect(second.result.current.deletions).toEqual([]);
  });

  it("treats an already deleted entry as removed", async () => {
    fake.client.memory.remove.mockRejectedValueOnce(
      new ORPCError("MEMORY_ENTRY_NOT_FOUND", { defined: true }),
    );
    const { result } = setupDelete();
    act(() => {
      result.current.schedule(undoEntry);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MEMORY_UNDO_DELAY + 10);
    });
    expect(result.current.deletions).toEqual([]);
  });

  it("restores a failed deletion and retries it", async () => {
    fake.client.memory.remove.mockRejectedValueOnce(new Error("offline"));
    const { result } = setupDelete();
    act(() => {
      result.current.schedule(undoEntry);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(MEMORY_UNDO_DELAY + 10);
    });
    expect(result.current.deletions[0]?.status).toBe("failed");
    await act(async () => {
      await result.current.retry(undoEntry);
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(result.current.deletions).toEqual([]);
    expect(fake.client.memory.remove).toHaveBeenCalledTimes(2);
  });
});
