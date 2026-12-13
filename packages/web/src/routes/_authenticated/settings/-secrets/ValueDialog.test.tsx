import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { SecretDto } from "@/definitions/secret.defn";

const fake = vi.hoisted(() => ({
  client: {
    secrets: { list: vi.fn(), setValue: vi.fn() },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { ValueDialog } = await import("./ValueDialog");

const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000001",
  scopeId: "00000000-0000-4000-8000-0000000000aa",
  key: "github",
  description: "GitHub token",
  includeChildScopes: true,
  reachChangedAt: null,
  reachChangedBy: null,
  valueSetAt: null,
  agentIds: [],
  grants: [],
  triggerNames: [],
  createdAt: new Date(),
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
  fake.client.secrets.setValue.mockReset();
});

describe("ValueDialog", () => {
  it("checks the length, saves the value and clears the field", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    fake.client.secrets.setValue.mockResolvedValue({
      ...secret,
      valueSetAt: new Date(),
    });
    renderWithProviders(
      <ValueDialog secret={secret} onClose={vi.fn()} onSaved={onSaved} />,
    );
    const field = screen.getByLabelText("Value");

    await user.type(field, " abc");
    await user.click(screen.getByRole("button", { name: "Save value" }));
    expect(
      await screen.findByText(/Enter a value of 4 to 8192 characters/),
    ).toBeVisible();
    expect(fake.client.secrets.setValue).not.toHaveBeenCalled();

    await user.type(field, "defg ");
    await user.click(screen.getByRole("button", { name: "Save value" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith("github");
    });
    expect(fake.client.secrets.setValue.mock.calls[0]?.[0]).toEqual({
      secretId: secret.id,
      value: "abcdefg",
    });
    expect(field).toHaveValue("");
    expect(field).toHaveAttribute("type", "password");
  });
});
