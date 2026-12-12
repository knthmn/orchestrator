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
import { orpc } from "@/lib/orpc";

mockElementSize();

const fake = vi.hoisted(() => ({
  client: {
    modelPools: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      makeDefault: vi.fn(),
      remove: vi.fn(),
    },
    modelConnections: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { ModelPoolsSection } = await import("./ModelPoolsSection");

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

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const rendered = render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ModelPoolsSection />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { ...rendered, queryClient };
}

async function row(name: string) {
  const cell = await screen.findByText(name, { selector: "span" });
  const found = cell.closest("li");
  if (found === null) throw new Error(`No row for ${name}`);
  return found;
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  fake.client.modelConnections.list.mockReset();
  fake.client.modelConnections.list.mockResolvedValue({
    connections,
    claudeCode: { found: true, version: "2" },
  });
  api.list.mockResolvedValue({ pools: [fallback, strong] });
});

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
      expect(screen.getByText("Claude Sonnet")).toBeVisible();
      expect(
        screen.queryByText("The pools could not be loaded."),
      ).not.toBeInTheDocument();
      await user.click(
        screen.getByRole("button", { name: "Model pool actions" }),
      );
      const create = await screen.findByRole("menuitem", { name: "New pool" });
      expect(create).toBeEnabled();
      await user.click(create);
      const dialog = await screen.findByRole("dialog", { name: "New pool" });
      await user.click(
        within(dialog).getByRole("button", { name: "Add model" }),
      );
      const model = within(dialog).getByRole("group", { name: "Model 1" });
      expect(within(model).getByLabelText("Model")).toHaveTextContent(
        "Claude Haiku",
      );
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

  it("makes an unusable default actionable", async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(
      await screen.findByRole("button", { name: "Edit default pool" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Default");
  });

  it("offers configuration when there is no default", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue({ pools: [] });
    renderSection();
    await user.click(
      await screen.findByRole("button", { name: "Create default pool" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "New pool" }),
    ).toBeInTheDocument();
  });

  it("keeps a usable default quiet", async () => {
    api.list.mockResolvedValue({ pools: [{ ...strong, isDefault: true }] });
    renderSection();
    await row("Strong");
    expect(
      screen.queryByRole("button", { name: "Edit default pool" }),
    ).not.toBeInTheDocument();
  });

  it("lists each pool with its models, its agents and its state", async () => {
    renderSection();

    const defaultRow = await row("Default");
    expect(within(defaultRow).getAllByText("Default")).toHaveLength(1);
    expect(defaultRow).toHaveTextContent("No available model");
    expect(defaultRow).toHaveTextContent("No models");
    expect(defaultRow).toHaveTextContent("2");
    const strongRow = await row("Strong");
    expect(strongRow).not.toHaveTextContent("No available model");
    expect(
      within(strongRow)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "ModelClaude SonnetConnectionWorkThinking levelHigh thinking",
      "ModelLlamaConnectionAny OpenAI-compatible connectionThinking levelNo thinking",
    ]);
  });

  it("creates a pool with several models", async () => {
    const user = userEvent.setup();
    api.create.mockResolvedValue({ pools: [fallback, strong] });
    renderSection();
    await row("Strong");

    await user.click(
      screen.getByRole("button", { name: "Model pool actions" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Name"), " Fast ");
    await user.click(within(dialog).getByRole("button", { name: "Add model" }));
    await user.click(within(dialog).getByRole("button", { name: "Add model" }));
    await chooseOption(
      user,
      within(
        within(dialog).getByRole("group", { name: "Model 1" }),
      ).getByLabelText("Model"),
      "Claude Sonnet",
    );
    await chooseOption(
      user,
      within(
        within(dialog).getByRole("group", { name: "Model 1" }),
      ).getByLabelText("Thinking level"),
      "High thinking",
    );
    await chooseOption(
      user,
      within(
        within(dialog).getByRole("group", { name: "Model 2" }),
      ).getByLabelText("Connection"),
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

  it("asks for a name and a model before it saves", async () => {
    const user = userEvent.setup();
    renderSection();
    await row("Strong");

    await user.click(
      screen.getByRole("button", { name: "Model pool actions" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "New pool" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));

    expect(within(dialog).getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(within(dialog).getByLabelText("Name")).toHaveFocus();
    await user.type(within(dialog).getByLabelText("Name"), "Fast");
    await user.click(within(dialog).getByRole("button", { name: "Save pool" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Add at least one model.",
    );
    expect(
      within(dialog).getByRole("button", { name: "Add model" }),
    ).toHaveFocus();
    expect(api.create).not.toHaveBeenCalled();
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
});
