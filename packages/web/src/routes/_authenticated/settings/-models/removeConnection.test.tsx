import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";
import type { ModelPoolDto, PoolEntry } from "@/definitions/modelPool.defn";

const fake = vi.hoisted(() => ({
  client: {
    modelConnections: { list: vi.fn(), remove: vi.fn() },
    modelPools: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { RemoveConnectionDialog } = await import("./RemoveConnectionDialog");

const studio: ModelConnectionDto = {
  id: "conn-studio000000",
  kind: "anthropic",
  name: "Studio",
  capacityWeight: 1,
  status: "signedIn",
  credential: "oauth",
  endpoint: null,
  models: [
    { id: "sonnet", name: "Claude Sonnet 4.6", thinkingLevels: ["off"] },
    { id: "haiku", name: "Claude Haiku", thinkingLevels: ["off"] },
  ],
};
const work: ModelConnectionDto = {
  ...studio,
  id: "conn-work00000000",
  name: "Work",
};
const codex: ModelConnectionDto = {
  ...studio,
  id: "conn-codex0000000",
  kind: "openai-codex",
  name: "Codex",
  models: [{ id: "gpt", name: "GPT-5.4", thinkingLevels: ["off"] }],
};

const entry = (target: PoolEntry["target"], modelId: string): PoolEntry => ({
  target,
  modelId,
  thinkingLevel: "off",
});
const onStudio = (modelId: string) =>
  entry({ kind: "connection", connectionId: studio.id }, modelId);
const anyAnthropic = (modelId: string) =>
  entry({ kind: "supplier", supplier: "anthropic" }, modelId);
const onCodex = entry({ kind: "connection", connectionId: codex.id }, "gpt");

const pool = (
  index: number,
  name: string,
  entries: PoolEntry[],
): ModelPoolDto => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  name,
  isDefault: index === 1,
  entries,
  available: true,
  agentCount: 0,
});

const api = fake.client;

function renderDialog(connection = studio) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onRemoved = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>
        <RemoveConnectionDialog
          connection={connection}
          onClose={vi.fn()}
          onRemoved={onRemoved}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { onRemoved, dialog: screen.getByRole("alertdialog") };
}

beforeEach(() => {
  api.modelConnections.list.mockReset();
  api.modelConnections.remove.mockReset();
  api.modelPools.list.mockReset();
  api.modelConnections.list.mockResolvedValue({
    connections: [studio, codex],
    claudeCode: { found: true, version: "2" },
  });
});

describe("RemoveConnectionDialog", () => {
  it("names the removed models and what each pool keeps", async () => {
    api.modelPools.list.mockResolvedValue({
      pools: [
        pool(1, "General", [onStudio("sonnet"), onCodex]),
        pool(2, "Solo", [onStudio("haiku")]),
        pool(3, "Unrelated", [onCodex]),
      ],
    });
    const { dialog } = renderDialog();
    expect(
      await within(dialog).findByText(
        "Removing Studio deletes its credentials and changes 2 model pools.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Removes Claude Sonnet 4.6 from the General pool.",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("General keeps GPT-5.4."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Removes Claude Haiku from the Solo pool."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Solo has no models left."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/Unrelated/)).not.toBeInTheDocument();
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeVisible();
  });

  it("keeps supplier rules and says they can match fewer connections", async () => {
    api.modelConnections.list.mockResolvedValue({
      connections: [studio, work, codex],
      claudeCode: { found: true, version: "2" },
    });
    api.modelPools.list.mockResolvedValue({
      pools: [pool(1, "Shared", [anyAnthropic("sonnet"), onCodex])],
    });
    const { dialog } = renderDialog();
    expect(
      await within(dialog).findByText(
        "In the Shared pool, Claude Sonnet 4.6 on any Anthropic connection stays but can match fewer connections.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/^Removes /)).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/keeps/)).not.toBeInTheDocument();
  });

  it("says a supplier rule matches nothing when no other connection fits", async () => {
    api.modelPools.list.mockResolvedValue({
      pools: [pool(1, "Shared", [anyAnthropic("sonnet")])],
    });
    const { dialog } = renderDialog();
    expect(
      await within(dialog).findByText(
        "In the Shared pool, Claude Sonnet 4.6 on any Anthropic connection stays but matches no connection.",
      ),
    ).toBeInTheDocument();
  });

  it("says when no pool uses the connection", async () => {
    api.modelPools.list.mockResolvedValue({
      pools: [pool(1, "Unrelated", [onCodex])],
    });
    const { dialog } = renderDialog();
    expect(
      await within(dialog).findByText(
        "Removing Studio deletes its credentials. No model pool uses it.",
      ),
    ).toBeInTheDocument();
  });

  it("does not claim pools are unaffected when they fail to load", async () => {
    const user = userEvent.setup();
    api.modelPools.list.mockRejectedValueOnce(new Error("unavailable"));
    api.modelPools.list.mockResolvedValue({
      pools: [pool(1, "General", [onStudio("sonnet")])],
    });
    const { dialog } = renderDialog();
    expect(
      await within(dialog).findByText(
        "The pools could not be loaded, so the changes to them are unknown.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/No model pool/)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Retry" }));
    expect(
      await within(dialog).findByText(
        "Removes Claude Sonnet 4.6 from the General pool.",
      ),
    ).toBeInTheDocument();
  });

  it("searches and pages many changed pools", async () => {
    const user = userEvent.setup();
    api.modelPools.list.mockResolvedValue({
      pools: Array.from({ length: 7 }, (_, index) =>
        pool(index + 1, `Pool ${String(index + 1)}`, [onStudio("sonnet")]),
      ),
    });
    const { dialog } = renderDialog();
    expect(
      await within(dialog).findByText(
        "Removing Studio deletes its credentials and changes 7 model pools.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText(/^Removes /)).toHaveLength(5);
    expect(within(dialog).getByText("1–5 of 7")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Next page" }));
    expect(within(dialog).getAllByText(/^Removes /)).toHaveLength(2);
    await user.type(
      within(dialog).getByRole("searchbox", { name: "Search changed pools" }),
      "Pool 3",
    );
    expect(
      within(dialog).getByText(
        "Removes Claude Sonnet 4.6 from the Pool 3 pool.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getAllByText(/^Removes /)).toHaveLength(1);
  });

  it("removes the connection", async () => {
    const user = userEvent.setup();
    api.modelPools.list.mockResolvedValue({ pools: [] });
    api.modelConnections.remove.mockResolvedValue({
      connections: [codex],
      claudeCode: { found: true, version: "2" },
    });
    const { dialog, onRemoved } = renderDialog();
    await user.click(
      within(dialog).getByRole("button", { name: "Remove connection" }),
    );
    await waitFor(() => {
      expect(onRemoved).toHaveBeenCalledWith("Studio");
    });
    expect(api.modelConnections.remove.mock.calls[0]?.[0]).toEqual({
      id: studio.id,
    });
  });
});
