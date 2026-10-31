import type { Page } from "@playwright/test";

export async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    return document.documentElement.dataset["hydrated"] === "true";
  });
}
