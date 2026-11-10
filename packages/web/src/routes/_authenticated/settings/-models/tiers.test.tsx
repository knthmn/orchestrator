import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { chooseOption, ComponentTestingProvider } from "@/components/testUtils";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import type {
  ModelTierDto,
  ModelTierListDto,
} from "@/definitions/modelTier.defn";

const fake = vi.hoisted(() => ({
  client: {
    modelTiers: { list: vi.fn(), set: vi.fn() },
    modelConnections: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { ModelTiersCard } = await import("./ModelTiersCard");

const api = fake.client.modelTiers;

const connections: ModelConnectionDto[] = [
  {
    id: "conn-work00000000",
    kind: "anthropic",
    name: "Work",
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
    status: "noKey",
    credential: null,
    endpoint: null,
    models: [{ id: "llama", name: "Llama", thinkingLevels: ["off"] }],
  },
  {
    id: "conn-plan00000000",
    kind: "minimax-cn",
    name: "Plan",
    status: "keyStored",
    credential: "apiKey",
    endpoint: null,
    models: [
      { id: "MiniMax-M2", name: "MiniMax M2", thinkingLevels: ["off", "high"] },
    ],
  },
];

const sonnetHigh = {
  connectionId: "conn-work00000000",
  modelId: "sonnet",
  thinkingLevel: "high",
} as const;

function tiers(
  overrides: Partial<Record<ModelTierDto["tier"], Partial<ModelTierDto>>> = {},
): ModelTierListDto {
  return {
    tiers: (["small", "medium", "large"] as const).map((tier) => ({
      tier,
      model: null,
      available: false,
      ...overrides[tier],
    })),
  };
}

function renderCard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <ModelTiersCard />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.list.mockReset();
  api.set.mockReset();
  fake.client.modelConnections.list.mockReset();
  fake.client.modelConnections.list.mockResolvedValue({
    connections,
    pluginErrors: [],
  });
});

function tierButton(tier: string) {
  return screen.findByRole("button", { name: `Change the ${tier} tier` });
}

describe("ModelTiersCard", () => {
  it("shows each tier with its model and the medium notice", async () => {
    api.list.mockResolvedValue(
      tiers({
        small: {
          model: { ...sonnetHigh, modelId: "gone" },
          available: false,
        },
        large: { model: sonnetHigh, available: true },
      }),
    );
    renderCard();

    expect(await tierButton("Large")).toHaveAccessibleDescription(
      "Work · Claude Sonnet · High thinking",
    );
    expect(await tierButton("Small")).toHaveAccessibleDescription(
      "Not available: gone",
    );
    expect(await tierButton("Medium")).toHaveAccessibleDescription("Not set");
    expect(
      screen.getByText("Agents cannot run until the medium tier has a model."),
    ).toBeInTheDocument();
  });

  it("warns when the medium model is not available", async () => {
    api.list.mockResolvedValue(
      tiers({ medium: { model: sonnetHigh, available: false } }),
    );
    renderCard();

    expect(await tierButton("Medium")).toHaveAccessibleDescription(
      "Not available: sonnet",
    );
    expect(
      screen.getByText(/The model of the medium tier is not available/),
    ).toBeInTheDocument();
  });

  it("waits for the connections before it shows the tiers", async () => {
    api.list.mockResolvedValue(
      tiers({ medium: { model: sonnetHigh, available: true } }),
    );
    fake.client.modelConnections.list.mockReturnValue(
      new Promise(() => undefined),
    );
    renderCard();

    expect(await screen.findByText("Loading tiers…")).toBeInTheDocument();
    expect(screen.queryByText(/Not available/)).not.toBeInTheDocument();
  });

  it("saves a model with a thinking level the model supports", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(tiers());
    api.set.mockResolvedValue(
      tiers({ medium: { model: sonnetHigh, available: true } }),
    );
    renderCard();

    await user.click(await tierButton("Medium"));
    const dialog = screen.getByRole("dialog", { name: "Medium tier" });
    expect(
      within(dialog).queryByRole("button", { name: "Clear tier" }),
    ).not.toBeInTheDocument();
    await chooseOption(
      user,
      within(dialog).getByLabelText("Model"),
      "Claude Sonnet",
    );
    await chooseOption(
      user,
      within(dialog).getByLabelText("Thinking level"),
      "High thinking",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save tier" }));

    await waitFor(() => {
      expect(api.set).toHaveBeenCalledWith(
        { tier: "medium", model: sonnetHigh },
        expect.anything(),
      );
    });
    expect(await tierButton("Medium")).toHaveAccessibleDescription(
      "Work · Claude Sonnet · High thinking",
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("keeps the thinking level only when the new model supports it", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(
      tiers({ large: { model: sonnetHigh, available: true } }),
    );
    renderCard();

    await user.click(await tierButton("Large"));
    const dialog = screen.getByRole("dialog");
    const level = within(dialog).getByLabelText("Thinking level");
    expect(level).toHaveTextContent("High thinking");
    await chooseOption(
      user,
      within(dialog).getByLabelText("Model"),
      "Claude Haiku",
    );
    expect(level).toHaveTextContent("No thinking");

    await chooseOption(user, level, "Low thinking");
    await chooseOption(
      user,
      within(dialog).getByLabelText("Model"),
      "Claude Sonnet",
    );
    expect(level).toHaveTextContent("Low thinking");

    await chooseOption(
      user,
      within(dialog).getByLabelText("Connection"),
      "Local",
    );
    expect(within(dialog).getByLabelText("Model")).toHaveTextContent("Llama");
    expect(level).toHaveTextContent("No thinking");
  });

  it("says when the current model is not available", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(
      tiers({
        small: { model: { ...sonnetHigh, modelId: "gone" }, available: false },
      }),
    );
    renderCard();

    await user.click(await tierButton("Small"));

    expect(
      screen.getByText(
        "The current model gone is not available. Choose another model.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Model")).not.toHaveTextContent("gone");
  });

  it("clears the small tier", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(
      tiers({ small: { model: sonnetHigh, available: true } }),
    );
    api.set.mockResolvedValue(tiers());
    renderCard();

    await user.click(await tierButton("Small"));
    await user.click(screen.getByRole("button", { name: "Clear tier" }));

    await waitFor(() => {
      expect(api.set).toHaveBeenCalledWith(
        { tier: "small", model: null },
        expect.anything(),
      );
    });
  });

  it("shows a server error on its field and clears it on change", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(tiers());
    api.set.mockRejectedValue(
      new ORPCError("MODEL_NOT_FOUND", { defined: true, status: 404 }),
    );
    renderCard();

    await user.click(await tierButton("Medium"));
    await user.click(screen.getByRole("button", { name: "Save tier" }));

    const model = screen.getByLabelText("Model");
    await waitFor(() => {
      expect(model).toHaveAccessibleDescription(
        "The model is no longer available. Choose another model.",
      );
    });
    expect(model).toHaveAttribute("aria-invalid", "true");
    expect(model).toHaveFocus();
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await chooseOption(user, model, "Claude Sonnet");
    expect(model).not.toHaveAttribute("aria-invalid", "true");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("moves to a listed model after the chosen one disappears", async () => {
    const user = userEvent.setup();
    const connectionsList = fake.client.modelConnections.list;
    api.list.mockResolvedValue(tiers());
    api.set
      .mockRejectedValueOnce(
        new ORPCError("MODEL_NOT_FOUND", { defined: true, status: 404 }),
      )
      .mockResolvedValueOnce(tiers());
    renderCard();

    await user.click(await tierButton("Medium"));
    const [work, local] = connections;
    if (work === undefined || local === undefined) throw new Error("fixture");
    connectionsList.mockResolvedValue({
      connections: [
        { ...work, models: work.models.filter((m) => m.id !== "haiku") },
        local,
      ],
      pluginErrors: [],
    });
    const callsBefore = connectionsList.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Save tier" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Model")).toHaveTextContent("Claude Sonnet");
    });
    expect(connectionsList.mock.calls.length).toBeGreaterThan(callsBefore);
    await user.click(screen.getByRole("button", { name: "Save tier" }));

    await waitFor(() => {
      expect(api.set).toHaveBeenLastCalledWith(
        {
          tier: "medium",
          model: { ...sonnetHigh, thinkingLevel: "off" },
        },
        expect.anything(),
      );
    });
  });

  it("shows an unsupported thinking level on its field", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(tiers());
    api.set.mockRejectedValue(
      new ORPCError("UNSUPPORTED_THINKING_LEVEL", {
        defined: true,
        status: 400,
      }),
    );
    renderCard();

    await user.click(await tierButton("Medium"));
    await user.click(screen.getByRole("button", { name: "Save tier" }));

    const level = screen.getByLabelText("Thinking level");
    await waitFor(() => {
      expect(level).toHaveAccessibleDescription(
        "The model does not support this thinking level. Choose another level.",
      );
    });
    expect(level).toHaveAttribute("aria-invalid", "true");
    expect(level).toHaveFocus();
    expect(
      screen.queryByText("The tier could not be saved. Try again."),
    ).not.toBeInTheDocument();
  });

  it("drops a thinking level that the refreshed model no longer supports", async () => {
    const user = userEvent.setup();
    const connectionsList = fake.client.modelConnections.list;
    api.list.mockResolvedValue(
      tiers({ medium: { model: sonnetHigh, available: true } }),
    );
    api.set
      .mockRejectedValueOnce(
        new ORPCError("UNSUPPORTED_THINKING_LEVEL", {
          defined: true,
          status: 400,
        }),
      )
      .mockResolvedValueOnce(tiers());
    renderCard();

    await user.click(await tierButton("Medium"));
    const [work, local] = connections;
    if (work === undefined || local === undefined) throw new Error("fixture");
    connectionsList.mockResolvedValue({
      connections: [
        {
          ...work,
          models: work.models.map((m) =>
            m.id === "sonnet" ? { ...m, thinkingLevels: ["off", "low"] } : m,
          ),
        },
        local,
      ],
      pluginErrors: [],
    });
    await user.click(screen.getByRole("button", { name: "Save tier" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Thinking level")).toHaveTextContent(
        "No thinking",
      );
    });
    await user.click(screen.getByRole("button", { name: "Save tier" }));

    await waitFor(() => {
      expect(api.set).toHaveBeenLastCalledWith(
        { tier: "medium", model: { ...sonnetHigh, thinkingLevel: "off" } },
        expect.anything(),
      );
    });
  });

  it("asks for a connection when no connection has a model", async () => {
    const user = userEvent.setup();
    api.list.mockResolvedValue(tiers());
    fake.client.modelConnections.list.mockResolvedValue({
      connections: [],
      pluginErrors: [],
    });
    renderCard();

    await user.click(await tierButton("Medium"));

    expect(
      screen.getByText(/No connection has a model yet/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Save tier" }),
    ).not.toBeInTheDocument();
  });

  it("offers the models of a coding-plan connection", async () => {
    const user = userEvent.setup();
    const planHigh = {
      connectionId: "conn-plan00000000",
      modelId: "MiniMax-M2",
      thinkingLevel: "high",
    } as const;
    api.list.mockResolvedValue(tiers());
    api.set.mockResolvedValue(
      tiers({ small: { model: planHigh, available: true } }),
    );
    renderCard();

    await user.click(await tierButton("Small"));
    const dialog = screen.getByRole("dialog", { name: "Small tier" });
    await chooseOption(
      user,
      within(dialog).getByLabelText("Connection"),
      "Plan",
    );
    expect(within(dialog).getByLabelText("Model")).toHaveTextContent(
      "MiniMax M2",
    );
    await chooseOption(
      user,
      within(dialog).getByLabelText("Thinking level"),
      "High thinking",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save tier" }));

    await waitFor(() => {
      expect(api.set).toHaveBeenCalledWith(
        { tier: "small", model: planHigh },
        expect.anything(),
      );
    });
    expect(await tierButton("Small")).toHaveAccessibleDescription(
      "Plan · MiniMax M2 · High thinking",
    );
  });
});
