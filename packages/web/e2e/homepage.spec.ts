import test from "@playwright/test";

const expect = test.expect;

test.describe("Home page", () => {
  test("renders", async ({ page }) => {
    await page.goto("http://localhost:3000");
    await expect(page.getByText("Agent Orchestrator")).toBeVisible();
  });
});
