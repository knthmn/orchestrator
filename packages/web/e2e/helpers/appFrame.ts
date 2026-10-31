import type { Page } from "@playwright/test";

export function sidebarTrigger(page: Page) {
  return page.getByRole("main").getByRole("button", { name: "Toggle sidebar" });
}
