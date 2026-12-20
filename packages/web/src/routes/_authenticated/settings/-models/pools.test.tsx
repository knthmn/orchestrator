import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  chooseOption,
  ComponentTestingProvider,
  mockElementSize,
} from "@/components/testUtils";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import type { ModelPoolDto, PoolEntry } from "@/definitions/modelPool.defn";

import { ModelSettingsPage } from "../models";

const fake = vi.hoisted(() => ({
  client: {
    modelPools: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      makeDefault: vi.fn(),
      remove: vi.fn(),
    },
    modelConnections: { list: vi.fn(), quotas: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { orpc } = await import("@/lib/orpc");

const api = fake.client.modelPools;

const connections: ModelConnectionDto[] = [
  {
    id: "conn-work00000000",
    kind: "anthropic",
    name: "Work",
    capacityWeight: 1,
    status: "signedIn",
    credential: "oauth",
    endpoint: null,
    models: [
      { id: "haiku", name: "Claude Haiku", thinkingLevels: ["off", "low"] },
      {
        id: "sonnet",
        name: "Claude Sonnet",
        thinkingLevels: ["off", "low", "high"],
      },
    ],
  },
  {
    id: "conn-local0000000",
    kind: "endpoint",
    name: "Local",
    capacityWeight: 1,
    status: "noKey",
    credential: null,
    endpoint: null,
    models: [{ id: "llama", name: "Llama", thinkingLevels: ["off"] }],
  },
];

const sonnetHigh: PoolEntry = {
  target: { kind: "connection", connectionId: "conn-work00000000" },
  modelId: "sonnet",
  thinkingLevel: "high",
};
const anyLlama: PoolEntry = {
  target: { kind: "supplier", supplier: "endpoint" },
  modelId: "llama",
  thinkingLevel: "off",
};

const pool = (overrides: Partial<ModelPoolDto>): ModelPoolDto => ({
  id: "00000000-0000-4000-8000-000000000001",
  name: "Default",
  isDefault: true,
  entries: [],
  available: false,
  agentCount: 0,
  ...overrides,
});

const fallback = pool({ agentCount: 2 });
const strong = pool({
  id: "00000000-0000-4000-8000-000000000002",
  name: "Strong",
  isDefault: false,
  entries: [sonnetHigh, anyLlama],
  available: true,
  agentCount: 3,
});

function renderSection(poolQuery?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ModelSettingsPage
          search={{ tab: "pools", poolQuery }}
          onSearch={() => {}}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { ...rendered, queryClient };
}

async function row(name: string) {
  const element = (
    await screen.findByRole("button", { name: `Actions for ${name}` })
  ).closest("li");
  if (element === null) throw new Error(`Missing pool row ${name}`);
  return element;
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  fake.client.modelConnections.quotas.mockResolvedValue({ quotas: [] });
  fake.client.modelConnections.list.mockReset();
  fake.client.modelConnections.list.mockResolvedValue({
    connections,
    claudeCode: { found: true, version: "2" },
  });
  api.list.mockResolvedValue({ pools: [fallback, strong] });
});

mockElementSize();

describe("ModelPoolsSection", () => {
  it.each(["pools", "connections"] as const)(
    "retains cached pools and creation controls when %s refetch fails",
    async (resource) => {
      const user = userEvent.setup();
      const { queryClient } = renderSection();
      await row("Strong");
      const request =
        resource === "pools" ? api.list : fake.client.modelConnections.list;
      request.mockRejectedValueOnce(new Error("Refresh unavailable"));
      await act(async () => {
        await queryClient.refetchQueries({
          queryKey:
            resource === "pools"
              ? orpc.modelPools.list.queryKey()
              : orpc.modelConnections.list.queryKey(),
          exact: true,
        });
      });

      const error = await screen.findByText(
        "The pools could not be refreshed.",
      );
      expect(await row("Strong")).toBeVisible();
      expect(screen.getByText("Claude Sonnet, Llama")).toBeVisible();
      expect(
        screen.queryByText("The pools could not be loaded."),
      ).not.toBeInTheDocument();
      const create = screen.getByRole("button", { name: "New pool" });
      expect(create).toBeEnabled();
      await user.click(create);
      const dialog = await screen.findByRole("dialog", { name: "New pool" });
      await user.click(
        within(dialog).getByRole("button", { name: "Add model" }),
      );
      expect(
        within(dialog).getByLabelText("Model 1", { exact: true }),
      ).toHaveTextContent("Claude Haiku");
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      const state = error.closest('[role="alert"]');
      if (!(state instanceof HTMLElement))
        throw new Error("Missing refresh error");
      await user.click(within(state).getByRole("button", { name: "Retry" }));
      await waitFor(() => {
        expect(
          screen.queryByText("The pools could not be refreshed."),
        ).not.toBeInTheDocument();
      });
      expect(await row("Strong")).toBeVisible();
    },
  );

  it("keeps a saved retained entry but excludes retained and incomplete models from new selections", async () => {
    const user = userEvent.setup();
    fake.client.modelConnections.list.mockResolvedValue({
      connections: connections.map((connection) =>
        connection.kind !== "anthropic"
          ? connection
          : {
              ...connection,
              models: connection.models.filter((model) => model.id !== "haiku"),
              catalog: {
                source: "claude",
                checkedAt: null,
                version: null,
                error: null,
                empty: false,
                retained: ["sonnet"],
                incomplete: ["haiku"],
              },
            },
      ),
      claudeCode: { found: true, version: "2" },
    });
    renderSection();
    const strongRow = await row("Strong");
    await user.click(
      within(strongRow).getByRole("button", { name: "Actions for Strong" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Model 1")).toHaveTextContent(
      "Claude Sonnet",
    );
    await user.click(within(dialog).getByRole("button", { name: "Add model" }));
    expect(within(dialog).getByLabelText("Model 3")).toHaveTextContent("Llama");
    await user.click(within(dialog).getByLabelText("Connection of model 3"));
    expect(
      screen.queryByRole("option", { name: "Work" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Any Anthropic connection" }),
    ).not.toBeInTheDocument();
  });

  it("excludes only supplier levels that would route to a retained connection", async () => {
    const user = userEvent.setup();
    const healthy = connections.find((item) => item.kind === "anthropic");
    if (!healthy) throw new Error("Missing subscription fixture");
    const retained: ModelConnectionDto = {
      ...healthy,
      id: "conn-other0000000",
      name: "Other",
      models: healthy.models.map((model) => ({
        ...model,
        thinkingLevels: ["off", "low"],
      })),
      catalog: {
        source: "claude",
        checkedAt: null,
        version: null,
        empty: false,
        error: null,
        incomplete: [],
        retained: ["haiku", "sonnet"],
      },
    };
    fake.client.modelConnections.list.mockResolvedValue({
      connections: [healthy, retained],
      claudeCode: { found: true, version: "2" },
    });
    renderSection();
    await user.click(
      await screen.findByRole("button", { name: "Actions for Default" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Add model" }));
    await chooseOption(
      user,
      dialog.getByLabelText("Connection of model 1"),
      "Any Anthropic connection",
    );
    expect(dialog.getByLabelText("Model 1")).toHaveTextContent("Claude Sonnet");
    await user.click(dialog.getByLabelText("Model 1"));
    await screen.findByRole("option", { name: /^Claude Sonnet/ });
    expect(
      screen.queryByRole("option", { name: /^Claude Haiku/ }),
    ).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(dialog.getByLabelText("Thinking level of model 1"));
    expect(
      (await screen.findAllByRole("option")).map(
        (option) => option.textContent,
      ),
    ).toEqual(["High thinking"]);
    await user.keyboard("{Escape}");
    await chooseOption(
      user,
      dialog.getByLabelText("Connection of model 1"),
      "Work",
    );
    await chooseOption(
      user,
      dialog.getByLabelText("Thinking level of model 1"),
      "Low thinking",
    );
    expect(
      dialog.getByLabelText("Thinking level of model 1"),
    ).toHaveTextContent("Low thinking");
  });

  it("makes an unusable default actionable", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({
      pools: [
        ...Array.from({ length: 5 }, (_, i) => ({
          ...strong,
          id: `00000000-0000-4000-8000-${String(i + 2).padStart(12, "0")}`,
          name: `Alternative ${String(i)}`,
        })),
        fallback,
      ],
    });
    renderSection();
    const defaultRow = await row("Default");
    expect(defaultRow).toHaveTextContent("No available model");
    expect(
      screen.queryByRole("button", { name: "Edit default pool" }),
    ).not.toBeInTheDocument();
    await user.click(
      within(defaultRow).getByRole("button", { name: "Actions for Default" }),
    );
    const edit = await screen.findByRole("menuitem", { name: "Edit" });
    expect(screen.getAllByRole("menuitem")[0]).toBe(edit);
    await user.click(edit);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Default");
  });

  it("offers configuration when there is no default", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({ pools: [] });
    renderSection();
    expect(await screen.findByText("No model pools")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "New pool" }));
    expect(
      await screen.findByRole("dialog", { name: "New pool" }),
    ).toBeInTheDocument();
  });

  it("keeps a usable default quiet", async () => {
    api.list.mockResolvedValue({ pools: [{ ...strong, isDefault: true }] });
    renderSection();
    await row("Strong");
    expect(
      screen.queryByRole("button", { name: /^(Edit|Create) default pool$/ }),
    ).not.toBeInTheDocument();
  });

  it("summarizes pools and expands the models with thinking and connection details", async () => {
    const user = userEvent.setup();
    renderSection();
    const defaultRow = await row("Default");
    expect(defaultRow).toHaveTextContent("Default pool, 2 agents");
    expect(
      within(defaultRow).getByRole("button", { name: "Details for Default" }),
    ).toHaveAccessibleDescription("Default pool, 2 agents");
    expect(defaultRow).toHaveTextContent("No available model");
    await user.click(
      within(defaultRow).getByRole("button", { name: "Details for Default" }),
    );
    expect(defaultRow).toHaveTextContent("No models");
    const strongRow = await row("Strong");
    expect(strongRow).not.toHaveTextContent("No available model");
    expect(strongRow).toHaveTextContent("3 agents");
    expect(strongRow).toHaveTextContent("Claude Sonnet, Llama");
    const toggle = within(strongRow).getByRole("button", {
      name: "Details for Strong",
      expanded: false,
    });
    expect(within(strongRow).queryByRole("list")).not.toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const [first, second] = within(strongRow).getAllByRole("listitem");
    expect(first).toHaveTextContent("Claude Sonnet");
    expect(first).toHaveTextContent("High thinking");
    expect(first).toHaveTextContent("Work");
    expect(second).toHaveTextContent("Llama");
    expect(second).toHaveTextContent("No thinking");
    expect(second).toHaveTextContent("Any OpenAI-compatible connection");
    await user.click(toggle);
    expect(within(strongRow).queryByRole("list")).not.toBeInTheDocument();
  });

  it("counts additional models and hides zero agent counts", async () => {
    api.list.mockResolvedValue({
      pools: [
        {
          ...strong,
          agentCount: 0,
          entries: [
            { ...sonnetHigh, thinkingLevel: "low" },
            ...strong.entries,
            { ...sonnetHigh, modelId: "haiku", thinkingLevel: "off" },
          ],
        },
      ],
    });
    renderSection();
    const strongRow = await row("Strong");
    expect(strongRow).toHaveTextContent("Claude Sonnet, Llama");
    expect(strongRow).toHaveTextContent("and 1 more");
    expect(strongRow).not.toHaveTextContent("Claude Haiku");
    expect(strongRow).not.toHaveTextContent("0 agents");
  });

  it.each([" strong ", "CLAUDE", "raw-id"])(
    "filters by pool name, model label or model ID: %s",
    async (query) => {
      api.list.mockResolvedValue({
        pools: [
          fallback,
          {
            ...strong,
            entries: [...strong.entries, { ...sonnetHigh, modelId: "raw-id" }],
          },
        ],
      });
      renderSection(query);
      expect(await row("Strong")).toBeVisible();
      expect(
        screen.queryByRole("button", { name: "Actions for Default" }),
      ).not.toBeInTheDocument();
    },
  );

  it("creates a pool with several models", async () => {
    const user = userEvent.setup();
    api.create.mockResolvedValue({ pools: [fallback, strong] });
    renderSection();
    await row("Strong");

    await user.click(screen.getByRole("button", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), " Fast ");
    await user.click(within(dialog).getByRole("button", { name: "Add model" }));
    await user.click(within(dialog).getByRole("button", { name: "Add model" }));
    await chooseOption(
      user,
      within(dialog).getByLabelText("Model 1"),
      "Claude Sonnet",
    );
    await chooseOption(
      user,
      within(dialog).getByLabelText("Thinking level of model 1"),
      "High thinking",
    );
    await chooseOption(
      user,
      within(dialog).getByLabelText("Connection of model 2"),
      "Any OpenAI-compatible connection",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));

    await waitFor(() => {
      expect(api.create).toHaveBeenCalledWith(
        { name: "Fast", entries: [sonnetHigh, anyLlama] },
        expect.anything(),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("requires a name and creates a pool without models", async () => {
    const user = userEvent.setup();
    api.create.mockResolvedValue({ pools: [fallback, strong] });
    renderSection();
    await row("Strong");

    await user.click(screen.getByRole("button", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));

    expect(within(dialog).getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(within(dialog).getByLabelText("Name")).toHaveFocus();
    await user.type(within(dialog).getByLabelText("Name"), "Fast");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));
    await waitFor(() => {
      expect(api.create).toHaveBeenCalledWith(
        { name: "Fast", entries: [] },
        expect.anything(),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it.each(["Default", "Renamed default"])(
    "saves an empty default pool as %s",
    async (name) => {
      const user = userEvent.setup();
      api.update.mockResolvedValue({ pools: [{ ...fallback, name }, strong] });
      renderSection();
      await user.click(
        within(await row("Default")).getByRole("button", {
          name: "Actions for Default",
        }),
      );
      await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
      const dialog = await screen.findByRole("dialog");
      if (name !== "Default") {
        await user.clear(within(dialog).getByLabelText("Name"));
        await user.type(within(dialog).getByLabelText("Name"), name);
      }
      await user.click(
        within(dialog).getByRole("button", { name: "Save pool" }),
      );
      await waitFor(() => {
        expect(api.update).toHaveBeenCalledWith(
          { id: fallback.id, name, entries: [] },
          expect.anything(),
        );
      });
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
    },
  );

  it("saves a pool after its last model is removed", async () => {
    const user = userEvent.setup();
    api.update.mockResolvedValue({
      pools: [fallback, { ...strong, entries: [], available: false }],
    });
    renderSection();
    await user.click(
      within(await row("Strong")).getByRole("button", {
        name: "Actions for Strong",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Remove model 2" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Remove model 1" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));
    await waitFor(() => {
      expect(api.update).toHaveBeenCalledWith(
        { id: strong.id, name: strong.name, entries: [] },
        expect.anything(),
      );
    });
  });

  it("explains a name that another pool has", async () => {
    const user = userEvent.setup();
    api.update.mockRejectedValue(
      new ORPCError("NAME_TAKEN", { status: 409, defined: true }),
    );
    renderSection();

    await user.click(
      within(await row("Strong")).getByRole("button", {
        name: "Actions for Strong",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Strong");
    await user.clear(within(dialog).getByLabelText("Name"));
    await user.type(within(dialog).getByLabelText("Name"), "Default");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));

    expect(
      await within(dialog).findByText(
        "Another pool already has this name. Choose another name.",
      ),
    ).toBeVisible();
    expect(api.update).toHaveBeenCalledWith(
      {
        id: strong.id,
        name: "Default",
        entries: [sonnetHigh, anyLlama],
      },
      expect.anything(),
    );
  });

  it("explains a pool that was deleted elsewhere", async () => {
    const user = userEvent.setup();
    api.update.mockRejectedValue(
      new ORPCError("POOL_NOT_FOUND", { status: 404, defined: true }),
    );
    renderSection();

    await user.click(
      within(await row("Strong")).getByRole("button", {
        name: "Actions for Strong",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));

    expect(
      await within(dialog).findByText(
        "This pool was deleted. Close the dialog to see the current pools.",
      ),
    ).toBeVisible();
  });

  it("makes a pool the default and offers no delete for the default", async () => {
    const user = userEvent.setup();
    api.makeDefault.mockResolvedValue({
      pools: [
        { ...fallback, isDefault: false },
        { ...strong, isDefault: true },
      ],
    });
    renderSection();

    await user.click(
      within(await row("Default")).getByRole("button", {
        name: "Actions for Default",
      }),
    );
    expect(
      screen.queryByRole("menuitem", { name: "Delete" }),
    ).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(
      within(await row("Strong")).getByRole("button", {
        name: "Actions for Strong",
      }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Make default" }),
    );

    await waitFor(() => {
      expect(api.makeDefault).toHaveBeenCalledWith(
        { id: strong.id },
        expect.anything(),
      );
    });
    await waitFor(async () => {
      expect(await row("Strong")).toHaveTextContent("Default pool, 3 agents");
      expect(await row("Default")).not.toHaveTextContent("Default pool");
    });
  });

  it("refuses to delete a pool that agents use, and deletes an unused one", async () => {
    const user = userEvent.setup();
    const spare = pool({
      id: "00000000-0000-4000-8000-000000000003",
      name: "Spare",
      isDefault: false,
      entries: [anyLlama],
      available: true,
    });
    api.list.mockResolvedValue({ pools: [fallback, spare, strong] });
    api.remove.mockResolvedValue({ pools: [fallback, strong] });
    renderSection();

    await user.click(
      within(await row("Strong")).getByRole("button", {
        name: "Actions for Strong",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const refused = await screen.findByRole("alertdialog");
    expect(refused).toHaveTextContent("Strong cannot be deleted");
    expect(refused).toHaveTextContent(
      "3 agents use this pool. Move them to another pool on their agent pages first.",
    );
    await user.click(within(refused).getByRole("button", { name: "Close" }));

    await user.click(
      within(await row("Spare")).getByRole("button", {
        name: "Actions for Spare",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const confirm = await screen.findByRole("alertdialog");
    await user.click(
      within(confirm).getByRole("button", { name: "Delete pool" }),
    );

    await waitFor(() => {
      expect(api.remove).toHaveBeenCalledWith(
        { id: spare.id },
        expect.anything(),
      );
    });
  });

  it("limits pools to ten unordered entries and lets entries be removed", async () => {
    const user = userEvent.setup();
    api.create.mockResolvedValue({ pools: [fallback, strong] });
    renderSection();
    await row("Strong");
    await user.click(screen.getByRole("button", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), "Fast");
    for (let index = 0; index < 10; index++) {
      await user.click(
        within(dialog).getByRole("button", { name: "Add model" }),
      );
    }
    expect(
      within(dialog).queryByRole("button", { name: "Add model" }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByText("Up to 10 models per pool.")).toBeVisible();
    await user.click(
      within(dialog).getByRole("button", { name: "Remove model 1" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Add model" }),
    ).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));
    await waitFor(() => {
      expect(api.create).toHaveBeenCalledWith(
        {
          name: "Fast",
          entries: Array.from({ length: 9 }, () => ({
            target: { kind: "connection", connectionId: "conn-work00000000" },
            modelId: "haiku",
            thinkingLevel: "off",
          })),
        },
        expect.anything(),
      );
    });
  });

  it("keeps the pool ID when its name changes", async () => {
    const user = userEvent.setup();
    api.update.mockResolvedValue({
      pools: [fallback, { ...strong, name: "Research" }],
    });
    renderSection();
    await user.click(
      within(await row("Strong")).getByRole("button", {
        name: "Actions for Strong",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Edit" }));
    const dialog = await screen.findByRole("dialog");
    await user.clear(within(dialog).getByLabelText("Name"));
    await user.type(within(dialog).getByLabelText("Name"), "Research");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));
    await waitFor(() => {
      expect(api.update).toHaveBeenCalledWith(
        { id: strong.id, name: "Research", entries: strong.entries },
        expect.anything(),
      );
    });
    expect(await row("Research")).toBeVisible();
  });

  it("offers retry when loading pools fails", async () => {
    const user = userEvent.setup();
    api.list.mockRejectedValueOnce(new Error("Unavailable"));
    renderSection();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The pools could not be loaded.",
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await row("Strong")).toBeVisible();
  });
});
