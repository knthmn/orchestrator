import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { SecretDto } from "@/definitions/secret.defn";

const fake = vi.hoisted(() => ({
  client: {
    secrets: {
      list: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { SecretDialog } = await import("./SecretDialog");

const secret: SecretDto = {
  id: "00000000-0000-4000-8000-000000000001",
  key: "github",
  description: "GitHub token",
  declaredBy: null,
  valueSetAt: null,
  grants: [],
  triggerNames: [],
  createdAt: new Date(),
};

function renderDialog(props: Partial<Parameters<typeof SecretDialog>[0]>) {
  const onSaved = vi.fn();
  render(
    <ComponentTestingProvider>
      <QueryClientProvider client={new QueryClient()}>
        <SecretDialog onSaved={onSaved} onClose={vi.fn()} {...props} />
      </QueryClientProvider>
    </ComponentTestingProvider>,
  );
  return { onSaved };
}

describe("SecretDialog", () => {
  it("creates a secret with a key and description and no access", async () => {
    fake.client.secrets.create.mockResolvedValue({ ...secret, key: "npm" });
    const { onSaved } = renderDialog({});

    expect(screen.queryByText(/agents/i)).toBeNull();
    await userEvent.type(screen.getByLabelText("Key"), "npm");
    await userEvent.type(screen.getByLabelText("Description"), "npm token");
    await userEvent.click(
      screen.getByRole("button", { name: "Create secret" }),
    );

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(fake.client.secrets.create.mock.calls[0]?.[0]).toEqual({
      key: "npm",
      description: "npm token",
    });
  });

  it("explains a taken key", async () => {
    const { ORPCError } = await import("@orpc/client");
    fake.client.secrets.create.mockRejectedValue(
      new ORPCError("KEY_TAKEN", { defined: true, status: 409 }),
    );
    renderDialog({});

    await userEvent.type(screen.getByLabelText("Key"), "github");
    await userEvent.click(
      screen.getByRole("button", { name: "Create secret" }),
    );

    expect(
      await screen.findByText(
        "Another secret already has this key. Choose another key.",
      ),
    ).toBeTruthy();
  });

  it("edits only the description of an existing secret", async () => {
    fake.client.secrets.update.mockResolvedValue(secret);
    const { onSaved } = renderDialog({ secret });

    expect(screen.queryByLabelText("Key")).toBeNull();
    const description = screen.getByLabelText("Description");
    await userEvent.clear(description);
    await userEvent.type(description, "Token");
    await userEvent.click(screen.getByRole("button", { name: "Save secret" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(fake.client.secrets.update.mock.calls[0]?.[0]).toEqual({
      secretId: secret.id,
      description: "Token",
    });
  });
});
