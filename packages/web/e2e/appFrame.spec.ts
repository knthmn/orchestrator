import test, { type Page } from "@playwright/test";

import { sidebarTrigger } from "./helpers/appFrame";
import { signIn, uniqueEmail } from "./helpers/signIn";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

function mainNav(page: Page) {
  return page.getByRole("navigation", { name: "Main" });
}

function desktopSidebar(page: Page) {
  return page.locator("[data-slot=sidebar][data-state]");
}

async function openSidebar(page: Page, isMobile: boolean) {
  if (isMobile) await sidebarTrigger(page).click();
  await expect(mainNav(page)).toBeVisible();
}

test.describe("App frame", () => {
  test("lists the main pages and marks the current one", async ({
    page,
    isMobile,
  }, testInfo) => {
    await signIn(page, uniqueEmail("frame-nav", testInfo));

    await openSidebar(page, isMobile);
    const dashboard = mainNav(page).getByRole("link", { name: "Dashboard" });
    const lead = mainNav(page).getByRole("link", { name: "Lead" });
    const settings = mainNav(page).getByRole("link", { name: "Settings" });
    await expect(dashboard).toHaveAttribute("aria-current", "page");
    await expect(settings).not.toHaveAttribute("aria-current", "page");

    await lead.click();
    await expect(page).toHaveURL(/\/agents\/default$/);
    await expect(page.getByRole("heading", { name: "Lead" })).toBeVisible();
    await openSidebar(page, isMobile);
    await expect(lead).toHaveAttribute("aria-current", "page");

    await settings.click();
    await expect(page).toHaveURL(/\/settings\/models$/);
    await expect(
      page.getByRole("heading", { name: "Model providers" }),
    ).toBeVisible();

    await openSidebar(page, isMobile);
    await expect(settings).toHaveAttribute("aria-current", "page");
    await expect(dashboard).not.toHaveAttribute("aria-current", "page");
  });

  test(
    "collapses and keeps the state after a reload",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-collapse", testInfo));
      await page.goto("/settings/models");
      await waitForHydration(page);

      await expect(desktopSidebar(page)).toHaveAttribute(
        "data-state",
        "expanded",
      );
      await expect(sidebarTrigger(page)).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await sidebarTrigger(page).click();
      await expect(desktopSidebar(page)).toHaveAttribute(
        "data-state",
        "collapsed",
      );
      await expect(sidebarTrigger(page)).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      const settingsNav = page.getByRole("navigation", { name: "Settings" });
      await expect(settingsNav).toHaveCount(0);
      const settings = mainNav(page).getByRole("link", { name: "Settings" });
      await expect(settings).toBeVisible();
      await mainNav(page).getByRole("link", { name: "Dashboard" }).focus();
      for (let link = 0; link < 8; link++) await page.keyboard.press("Tab");
      await expect(settings).toBeFocused();
      await expect(
        page.locator("[data-slot=tooltip-content]", { hasText: "Settings" }),
      ).toBeVisible();

      await page.reload();
      await waitForHydration(page);
      await expect(desktopSidebar(page)).toHaveAttribute(
        "data-state",
        "collapsed",
      );

      await page.keyboard.press("ControlOrMeta+b");
      await expect(desktopSidebar(page)).toHaveAttribute(
        "data-state",
        "expanded",
      );
      await expect(settingsNav).toBeVisible();

      await settingsNav.getByRole("link", { name: "Model providers" }).focus();
      await page.keyboard.press("ControlOrMeta+b");
      await expect(settingsNav).toHaveCount(0);
      await expect(settings).toBeFocused();
    },
  );

  test("opens as a sheet", { tag: "@mobile" }, async ({ page }, testInfo) => {
    await signIn(page, uniqueEmail("frame-sheet", testInfo));

    await expect(mainNav(page)).toBeHidden();
    await sidebarTrigger(page).click();
    const sheet = page.getByRole("dialog", { name: "Navigation" });
    await expect(sheet).toBeVisible();

    await sheet.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings\/models$/);
    await expect(sheet).toBeHidden();

    await sidebarTrigger(page).focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Dashboard" })).toBeFocused();
    for (const name of [
      "Lead",
      "Agents",
      "Inbox",
      "Messages",
      "Skills",
      "Memory",
      "Triggers",
      "Settings",
    ]) {
      await page.keyboard.press("Tab");
      await expect(sheet.getByRole("link", { name })).toBeFocused();
    }
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(sidebarTrigger(page)).toBeFocused();

    await sidebarTrigger(page).click();
    await sheet.getByRole("button", { name: "Close" }).click();
    await expect(sheet).toBeHidden();
  });

  test(
    "works with the keyboard",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-keyboard", testInfo));

      const dashboard = mainNav(page).getByRole("link", { name: "Dashboard" });
      const lead = mainNav(page).getByRole("link", { name: "Lead" });
      const settings = mainNav(page).getByRole("link", { name: "Settings" });
      const userMenu = page.getByRole("button", { name: /frame-keyboard/ });

      await dashboard.focus();
      await page.keyboard.press("Tab");
      await expect(lead).toBeFocused();
      for (const name of [
        "Agents",
        "Inbox",
        "Messages",
        "Skills",
        "Memory",
        "Triggers",
      ]) {
        await page.keyboard.press("Tab");
        await expect(mainNav(page).getByRole("link", { name })).toBeFocused();
      }
      await page.keyboard.press("Tab");
      await expect(settings).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(userMenu).toBeFocused();

      await page.keyboard.press("Shift+Tab");
      await expect(settings).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/settings\/models$/);

      await userMenu.focus();
      await page.keyboard.press("Enter");
      const signOut = page.getByRole("menuitem", { name: "Sign out" });
      await expect(signOut).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await expect(signOut).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/$/);
    },
  );

  test("shows the user and signs out", async ({ page, isMobile }, testInfo) => {
    const email = uniqueEmail("frame-user", testInfo);
    await signIn(page, email);

    await openSidebar(page, isMobile);
    const userMenu = page.getByRole("button", { name: email });
    await expect(userMenu).toBeVisible();
    await userMenu.click();
    await expect(page.getByRole("menu").getByText(email)).toBeVisible();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/signin\?redirectUrl=dashboard$/);
    await expect(
      page.getByRole("button", { name: "Send Sign-In Code" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/signin\?redirectUrl=dashboard$/);
  });

  test(
    "opens the settings layout from /settings",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-settings", testInfo));

      await page.goto("/settings");
      await expect(page).toHaveURL(/\/settings\/models$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Settings" }),
      ).toBeVisible();
      const settingsNav = page.getByRole("navigation", { name: "Settings" });
      const models = settingsNav.getByRole("link", { name: "Model providers" });
      const secrets = settingsNav.getByRole("link", { name: "Secrets" });
      await expect(models).toHaveAttribute("aria-current", "page");

      await secrets.click();
      await expect(page).toHaveURL(/\/settings\/secrets$/);
      await expect(secrets).toHaveAttribute("aria-current", "page");
      await expect(models).not.toHaveAttribute("aria-current", "page");
      await expect(
        mainNav(page).getByRole("link", { name: "Settings" }),
      ).toHaveAttribute("aria-current", "page");
    },
  );

  test(
    "shows the settings pages in the sheet",
    { tag: "@mobile" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-settings-sheet", testInfo));

      await page.goto("/settings/models");
      await waitForHydration(page);
      await sidebarTrigger(page).click();
      const sheet = page.getByRole("dialog", { name: "Navigation" });
      await expect(
        sheet.getByRole("link", { name: "Model providers" }),
      ).toHaveAttribute("aria-current", "page");

      await sheet.getByRole("link", { name: "Secrets" }).click();
      await expect(page).toHaveURL(/\/settings\/secrets$/);
      await expect(sheet).toBeHidden();
      await expect(
        page.getByRole("heading", { name: "Secrets" }),
      ).toBeVisible();
    },
  );

  test(
    "has no section sidebar on pages without sub-pages",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-flat", testInfo));

      await expect(mainNav(page)).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "Settings" }),
      ).toHaveCount(0);
      await expect(sidebarTrigger(page)).toBeHidden();

      await page.keyboard.press("ControlOrMeta+b");
      await mainNav(page).getByRole("link", { name: "Settings" }).click();
      await expect(desktopSidebar(page)).toHaveAttribute(
        "data-state",
        "expanded",
      );
    },
  );

  test("sends a signed-out visitor to sign in", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/signin\?redirectUrl=settings%2Fmodels$/);
    await expect(
      page.getByRole("button", { name: "Send Sign-In Code" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/signin\?redirectUrl=settings%2Fmodels$/);

    await page.goto("/settings/models?tab=tiers#small");
    await expect(page).toHaveURL(
      /\/signin\?redirectUrl=settings%2Fmodels%3Ftab%3Dtiers%23small$/,
    );
  });

  test("is not on public pages", async ({ page }) => {
    for (const path of ["/", "/signin"]) {
      await page.goto(path);
      await waitForHydration(page);
      await expect(
        page.getByRole("button", { name: "Toggle sidebar" }),
      ).toHaveCount(0);
      await expect(mainNav(page)).toHaveCount(0);
    }
  });
});
