import test from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

const publicRoutes = [
  { name: "home", path: "/" },
  { name: "sign in", path: "/signin" },
];

test.describe("Accessibility", () => {
  for (const route of publicRoutes) {
    test(`${route.name} page has no WCAG AA violations`, async ({ page }) => {
      await page.goto(route.path);
      await waitForHydration(page);
      const violations = await scanForA11yViolations(page);
      expect(summarizeViolations(violations)).toEqual([]);
    });
  }
});
