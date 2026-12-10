import test, { type Page } from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { sidebarTrigger } from "./helpers/appFrame";
import { signIn, uniqueEmail } from "./helpers/signIn";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

const publicRoutes = [
  { name: "home", path: "/" },
  { name: "sign in", path: "/signin" },
];

async function expectNoViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const violations = await scanForA11yViolations(page);
  expect(summarizeViolations(violations)).toEqual([]);
}

test.describe("Accessibility", () => {
  for (const route of publicRoutes) {
    test(`${route.name} page has no WCAG AA violations`, async ({ page }) => {
      await page.goto(route.path);
      await waitForHydration(page);
      const violations = await scanForA11yViolations(page);
      expect(summarizeViolations(violations)).toEqual([]);
    });
  }

  test("signed-in pages and the app frame have no WCAG AA violations", async ({
    page,
  }, testInfo) => {
    const email = uniqueEmail("a11y", testInfo);
    await signIn(page, email);
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, {
      timeout: 10000,
    });
    await expectNoViolations(page);

    await page.goto("/settings/models");
    await expect(
      page.getByRole("heading", { name: "Model providers" }),
    ).toBeVisible();
    await expectNoViolations(page);

    await page.goto("/agents");
    await expect(page.getByRole("table", { name: "Agents" })).toBeVisible();
    await expectNoViolations(page);

    await page.goto("/settings/secrets");
    await page.getByRole("button", { name: "New secret" }).click();
    await expect(
      page.getByRole("dialog", { name: "New secret" }),
    ).toBeVisible();
    await expectNoViolations(page);
    await page.keyboard.press("Escape");
  });

  test(
    "the user menu has no WCAG AA violations",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      const email = uniqueEmail("a11y-menu", testInfo);
      await signIn(page, email);
      await page.getByRole("button", { name: email }).click();
      await expect(
        page.getByRole("menuitem", { name: "Sign out" }),
      ).toBeVisible();
      await expectNoViolations(page);
    },
  );

  test(
    "the navigation sheet and its user menu have no WCAG AA violations",
    { tag: "@mobile" },
    async ({ page }, testInfo) => {
      const email = uniqueEmail("a11y-sheet", testInfo);
      await signIn(page, email);
      await sidebarTrigger(page).click();
      await expect(
        page.getByRole("dialog", { name: "Navigation" }),
      ).toBeVisible();
      await expectNoViolations(page);

      await page.getByRole("button", { name: email }).click();
      await expect(
        page.getByRole("menuitem", { name: "Sign out" }),
      ).toBeVisible();
      await expectNoViolations(page);
    },
  );
});
