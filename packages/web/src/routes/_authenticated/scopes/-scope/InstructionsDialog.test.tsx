import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import type { ScopeDto } from "@/definitions/scope.defn";

import type { TextTarget } from "./InstructionsDialog";

const fake = vi.hoisted(() => ({
  client: {
    scopes: {
      setInstructions: vi.fn(),
      setTrustPolicy: vi.fn(),
      setOrganizationInstructions: vi.fn(),
    },
  },
}));

vi.mock("@/lib/orpc", () => ({
  client: fake.client,
  orpc: createTanstackQueryUtils(fake.client as never),
}));

const { InstructionsDialog } = await import("./InstructionsDialog");

const team: ScopeDto = {
  id: "00000000-0000-4000-8000-000000000002",
  slug: "team",
  name: "Team",
  color: "gray",
  instructions: "Old rule.",
  trustPolicy: "Follow Ann.",
  createdAt: new Date(0),
};

function renderDialog(
  target: TextTarget = { kind: "instructions", scope: team },
) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { mutations: { retry: false } },
        })
      }
    >
      <ComponentTestingProvider>
        <InstructionsDialog
          target={target}
          onSaved={onSaved}
          onClose={onClose}
        />
      </ComponentTestingProvider>
    </QueryClientProvider>,
  );
  return { onSaved, onClose };
}

beforeEach(() => {
  fake.client.scopes.setInstructions.mockReset();
  fake.client.scopes.setTrustPolicy.mockReset();
  fake.client.scopes.setOrganizationInstructions.mockReset();
});

describe("InstructionsDialog", () => {
  it("refuses more than 4000 characters without saving", async () => {
    const user = userEvent.setup();
    renderDialog();
    const box = screen.getByRole("textbox", { name: "Instructions" });
    await user.clear(box);
    await user.click(box);
    await user.paste("x".repeat(4002));

    expect(screen.getByText("2 characters too many")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save instructions" }));

    expect(
      screen.getByText("Shorten the instructions to 4000 characters or fewer."),
    ).toBeVisible();
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveFocus();
    expect(fake.client.scopes.setInstructions).not.toHaveBeenCalled();
  });

  it("announces the characters left only after typing stops", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({
        advanceTimers: (ms) => vi.advanceTimersByTime(ms),
      });
      renderDialog();
      const status = screen.getByRole("status");
      expect(status).toHaveTextContent("3,991 characters left");
      expect(
        screen.getByText("3,991 characters left", {
          selector: "[data-slot=field-description]",
        }),
      ).not.toHaveAttribute("aria-live");

      await user.type(
        screen.getByRole("textbox", { name: "Instructions" }),
        " More.",
      );
      expect(status).toHaveTextContent("3,991 characters left");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100);
      });
      expect(status).toHaveTextContent("3,985 characters left");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps edits when the backdrop is clicked", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await user.type(
      screen.getByRole("textbox", { name: "Instructions" }),
      " More.",
    );
    const backdrop = document.querySelector("[data-slot=dialog-overlay]");
    expect(backdrop).not.toBeNull();
    await user.click(backdrop as Element);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("saves the trimmed text and closes", async () => {
    const user = userEvent.setup();
    fake.client.scopes.setInstructions.mockResolvedValue({
      ...team,
      instructions: "New rule.",
    });
    const { onSaved, onClose } = renderDialog();
    const box = screen.getByRole("textbox", { name: "Instructions" });
    expect(box).toHaveValue("Old rule.");
    await user.clear(box);
    await user.type(box, "  New rule.  ");
    await user.click(screen.getByRole("button", { name: "Save instructions" }));

    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(fake.client.scopes.setInstructions).toHaveBeenCalledWith({
      scopeId: team.id,
      instructions: "New rule.",
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it("saves the trust policy of a scope", async () => {
    const user = userEvent.setup();
    fake.client.scopes.setTrustPolicy.mockResolvedValue(team);
    const { onClose } = renderDialog({ kind: "trust", scope: team });
    const box = screen.getByRole("textbox", { name: "Trust policy" });
    expect(box).toHaveValue("Follow Ann.");
    await user.type(box, " Share summaries.");
    await user.click(screen.getByRole("button", { name: "Save trust policy" }));

    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(fake.client.scopes.setTrustPolicy).toHaveBeenCalledWith({
      scopeId: team.id,
      trustPolicy: "Follow Ann. Share summaries.",
    });
  });

  it("saves the organization instructions", async () => {
    const user = userEvent.setup();
    fake.client.scopes.setOrganizationInstructions.mockResolvedValue({});
    const { onClose } = renderDialog({
      kind: "organization",
      instructions: "Be kind.",
    });
    expect(
      screen.getByRole("heading", { name: "Organization instructions" }),
    ).toBeVisible();
    const box = screen.getByRole("textbox", { name: "Instructions" });
    await user.clear(box);
    await user.type(box, "Be brief.");
    await user.click(screen.getByRole("button", { name: "Save instructions" }));

    await vi.waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
    expect(fake.client.scopes.setOrganizationInstructions).toHaveBeenCalledWith(
      { instructions: "Be brief." },
    );
  });
});
