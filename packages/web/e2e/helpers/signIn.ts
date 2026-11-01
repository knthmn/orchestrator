import test, { type Page, type TestInfo } from "@playwright/test";

import { getOtpFromEmail } from "./mailpit";
import { uniqueSuffix } from "./uniqueSuffix";
import { waitForHydration } from "./waitForHydration";

const expect = test.expect;

export function uniqueEmail(prefix: string, testInfo: TestInfo) {
  const projectSlug = testInfo.project.name.toLowerCase().replace(/\s+/g, "-");
  return `${prefix}-${projectSlug}-${uniqueSuffix()}@example.com`;
}

export async function signIn(page: Page, email: string) {
  await page.goto("/signin");
  await waitForHydration(page);
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  await page.getByRole("textbox", { name: /email/i }).press("Enter");
  await expect(
    page.getByRole("button", { name: /verify and sign in/i }),
  ).toBeVisible();

  const otp = await getOtpFromEmail(email);
  await page.locator("input[data-slot='input-otp']").fill(otp);
  await page.getByRole("button", { name: /verify and sign in/i }).click();

  await expect(page).toHaveURL(/\/dashboard/);
}
