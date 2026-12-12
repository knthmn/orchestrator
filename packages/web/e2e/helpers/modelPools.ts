import type { Locator, Page } from "@playwright/test";

export function modelPoolRow(page: Page, name: string) {
  return page
    .getByRole("region", { name: /^Model pools/ })
    .getByRole("listitem")
    .filter({
      has: page.getByRole("button", {
        name: `Actions for ${name}`,
        exact: true,
      }),
    });
}

export async function openNewPool(page: Page) {
  await page
    .getByRole("region", { name: /^Model pools/ })
    .getByRole("button", { name: "Model pool actions", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "New pool", exact: true }).click();
}

export function poolEntry(dialog: Locator, position: number) {
  return dialog.getByRole("group", { name: `Model ${position}`, exact: true });
}
