import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";

import { CopyField } from "./CopyField";

describe("CopyField", () => {
  it("shows a read-only value and copies it", async () => {
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, "writeText");
    render(
      <ComponentTestingProvider>
        <CopyField
          label="Redirect URI"
          value="https://orchestrator.example.com/oauth/callback"
          hint="Register this redirect URI at the provider."
        />
      </ComponentTestingProvider>,
    );
    const field = screen.getByRole("textbox", { name: "Redirect URI" });
    expect(field).toHaveValue(
      "https://orchestrator.example.com/oauth/callback",
    );
    expect(field).toHaveAttribute("readonly");
    expect(field).toHaveAccessibleDescription(
      "Register this redirect URI at the provider.",
    );
    await user.click(screen.getByRole("button", { name: "Copy Redirect URI" }));
    expect(clipboard).toHaveBeenCalledWith(
      "https://orchestrator.example.com/oauth/callback",
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Copied.");
  });

  it("offers a retry when the clipboard is unavailable", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
      new Error("denied"),
    );
    render(
      <ComponentTestingProvider>
        <CopyField label="Redirect URI" value="https://example.test/cb" />
      </ComponentTestingProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Copy Redirect URI" }));
    expect(
      await screen.findByText("Could not copy. Select the text and copy it."),
    ).toBeVisible();
  });
});
