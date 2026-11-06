import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { ComponentTestingProvider } from "@/components/testUtils";
import { SidebarProvider } from "@/components/ui/sidebar";

import { type FrameUser, UserMenu } from "./UserMenu";

function renderMenu(user: FrameUser, onSignOut = vi.fn()) {
  render(
    <ComponentTestingProvider>
      <SidebarProvider>
        <UserMenu variant="sidebar" user={user} onSignOut={onSignOut} />
      </SidebarProvider>
    </ComponentTestingProvider>,
  );
  return onSignOut;
}

describe("UserMenu", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  it("shows the name and the email", async () => {
    renderMenu({ name: "Ada Lovelace", email: "ada@example.com" });

    const trigger = screen.getByRole("button", {
      name: "Account: Ada Lovelace, ada@example.com",
    });
    await userEvent.click(trigger);

    const menu = await screen.findByRole("menu");
    expect(menu).toHaveTextContent("Ada Lovelace");
    expect(menu).toHaveTextContent("ada@example.com");
  });

  it("shows only the email when the name is empty", () => {
    renderMenu({ name: " ", email: "ada@example.com" });

    expect(
      screen.getByRole("button", { name: "Account: ada@example.com" }),
    ).toBeInTheDocument();
  });

  it("signs out", async () => {
    const onSignOut = renderMenu({ name: "", email: "ada@example.com" });

    await userEvent.click(
      screen.getByRole("button", { name: "Account: ada@example.com" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Sign out" }),
    );

    expect(onSignOut).toHaveBeenCalledOnce();
  });
});
