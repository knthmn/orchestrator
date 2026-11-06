import type { Locator, Page } from "@playwright/test";

export async function chooseOption(
  page: Page,
  trigger: Locator,
  option: string,
) {
  await trigger.click();
  await page.getByRole("option", { name: option, exact: true }).click();
}
