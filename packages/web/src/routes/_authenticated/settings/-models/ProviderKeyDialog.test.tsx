import { ORPCError } from "@orpc/client";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ModelConnectionDto } from "@/definitions/modelConnection.defn";

const fake = vi.hoisted(() => ({
  client: {
    modelConnections: {
      list: vi.fn(),
      saveProviderKey: vi.fn(),
      test: vi.fn(),
    },
    modelPools: { list: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { ProviderKeyDialog } = await import("./ProviderKeyDialog");

const api = fake.client.modelConnections;
const emptyList = {
  connections: [],
  claudeCode: { found: false, version: null },
};

const plan: ModelConnectionDto = {
  id: "conn-plan00000000",
  kind: "minimax-cn",
  name: "Plan",
  capacityWeight: 5,
  status: "keyStored",
  credential: "apiKey",
  endpoint: null,
  models: [],
};

function renderWithProviders(node: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ComponentTestingProvider>{node}</ComponentTestingProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const mock of Object.values(api)) mock.mockReset();
  api.list.mockResolvedValue(emptyList);
  api.saveProviderKey.mockResolvedValue(emptyList);
});

describe("ProviderKeyDialog", () => {
  it("keeps credentials in the body and save actions in the footer", () => {
    renderWithProviders(
      <ProviderKeyDialog
        kind="minimax-cn"
        connection={plan}
        onClose={vi.fn()}
      />,
    );
    const body = screen
      .getByLabelText("API key")
      .closest('[data-slot="dialog-body"]');
    expect(body).not.toBeNull();
    expect(body).toContainElement(
      screen.getByRole("button", { name: "Test connection" }),
    );
    expect(body).not.toContainElement(
      screen.getByRole("button", { name: "Save connection" }),
    );
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  });

  it("saves a new Anthropic API key and explains its billing", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <ProviderKeyDialog
        kind="anthropic-api"
        connection={undefined}
        onClose={onClose}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Connect Anthropic API key" }),
    ).toHaveAccessibleDescription(/separately from Claude Pro or Max/);
    expect(screen.queryByText(/Claude Code/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Base URL/)).not.toBeInTheDocument();
    expect(screen.getByLabelText("API key")).toHaveAttribute(
      "type",
      "password",
    );

    await user.type(screen.getByLabelText("Name"), " Billing ");
    await user.type(screen.getByLabelText("API key"), " sk-test ");
    await user.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(api.saveProviderKey.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 1,
      kind: "anthropic-api",
      name: "Billing",
      key: "sk-test",
    });
  });

  it("explains Gemini API billing", () => {
    renderWithProviders(
      <ProviderKeyDialog
        kind="google"
        connection={undefined}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "Connect Google Gemini API key" }),
    ).toHaveAccessibleDescription(/Gemini API account/);
  });

  it("asks for a name and a key before it saves", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ProviderKeyDialog
        kind="minimax"
        connection={undefined}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("dialog", {
        name: "Connect MiniMax coding plan (global)",
      }),
    ).toHaveAccessibleDescription(
      /belongs to your MiniMax coding plan \(global\)/,
    );
    await user.click(screen.getByRole("button", { name: "Save connection" }));

    expect(
      await screen.findByText("Enter a name of 1 to 60 characters."),
    ).toBeInTheDocument();
    expect(screen.getByText("Enter the API key.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(api.saveProviderKey).not.toHaveBeenCalled();
  });

  it("keeps the stored key when the key field stays empty", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderWithProviders(
      <ProviderKeyDialog
        kind="minimax-cn"
        connection={plan}
        onClose={onClose}
      />,
    );

    expect(
      screen.getByRole("dialog", { name: "MiniMax coding plan (China)" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("API key")).toHaveValue("");
    expect(screen.getByText(/A key is stored/)).toBeInTheDocument();

    expect(screen.getByLabelText("Capacity weight")).toHaveValue(5);
    await user.clear(screen.getByLabelText("Capacity weight"));
    await user.type(screen.getByLabelText("Capacity weight"), "2.5");
    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Team plan");
    await user.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(api.saveProviderKey.mock.calls[0]?.[0]).toEqual({
      capacityWeight: 2.5,
      id: plan.id,
      kind: "minimax-cn",
      name: "Team plan",
    });
  });

  it("rejects zero capacity weight without saving", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <ProviderKeyDialog
        kind="minimax-cn"
        connection={plan}
        onClose={vi.fn()}
      />,
    );
    await user.clear(screen.getByLabelText("Capacity weight"));
    await user.type(screen.getByLabelText("Capacity weight"), "0");
    await user.click(screen.getByRole("button", { name: "Save connection" }));
    expect(
      await screen.findByText("Enter a positive, finite capacity weight."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Capacity weight")).toHaveFocus();
    expect(api.saveProviderKey).not.toHaveBeenCalled();
  });

  it("shows a duplicate name next to the name field", async () => {
    const user = userEvent.setup();
    api.saveProviderKey.mockRejectedValue(
      new ORPCError("DUPLICATE_NAME", { defined: true, status: 409 }),
    );
    renderWithProviders(
      <ProviderKeyDialog
        kind="minimax-cn"
        connection={plan}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Save connection" }));

    expect(
      await screen.findByText(
        "Another connection has this name. Choose another name.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("tests a saved connection", async () => {
    const user = userEvent.setup();
    api.test.mockResolvedValue({
      ok: true,
      model: "MiniMax M2",
      durationMs: 800,
    });
    renderWithProviders(
      <ProviderKeyDialog
        kind="minimax-cn"
        connection={plan}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Test connection" }));

    expect(
      await screen.findByText("MiniMax M2 answered in 0.8 s."),
    ).toBeInTheDocument();
    expect(api.test.mock.calls[0]?.[0]).toEqual({ id: plan.id });
  });
});
