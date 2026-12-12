import type { Page } from "@playwright/test";

export function modelPoolRow(page: Page, name: string) {
  return page
    .getByRole("region", { name: /^Model pools/ })
    .getByRole("row")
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
    .getByRole("button", { name: "New pool", exact: true })
    .click();
}
