import test from "@playwright/test";

import { getOtpFromEmail } from "./helpers/mailpit";
import { uniqueSuffix } from "./helpers/uniqueSuffix";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

test.describe("User Sign In Flow", () => {
  test("complete OTP sign in flow", async ({ page }, testInfo) => {
    const projectSlug = testInfo.project.name
      .toLowerCase()
      .replace(/\s+/g, "-");
    const email = `test-${projectSlug}-${uniqueSuffix()}@example.com`;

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
  });
});
