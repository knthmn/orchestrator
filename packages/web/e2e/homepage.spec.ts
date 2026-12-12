import test from "@playwright/test";

const expect = test.expect;

test.describe("Home page", () => {
  test("opens the sign-in form for an anonymous visitor", async ({ page }) => {
    await page.goto("http://localhost:3000");
    await expect(page).toHaveURL(/\/signin(?:\?|$)/);
    await expect(page.getByRole("textbox", { name: /email/i })).toBeVisible();
    await expect(
      page.getByRole("button", { name: /send (sign-in )?code/i }),
    ).toBeVisible();
  });
});
