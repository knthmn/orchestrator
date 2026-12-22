import test, { type Page } from "@playwright/test";

import { sidebarTrigger } from "./helpers/appFrame";
import { openAgent } from "./helpers/chat";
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
    const agents = mainNav(page).getByRole("link", { name: "Agents" });
    const settings = mainNav(page).getByRole("link", { name: "Settings" });
    await expect(agents).toHaveAttribute("aria-current", "page");
    await expect(settings).not.toHaveAttribute("aria-current", "page");

    await agents.click();
    await expect(page).toHaveURL(/\/agents$/);
    await expect(page).toHaveTitle("Agents | Agent Orchestrator");
    await openAgent(page, "Lead");
    await expect(page).toHaveURL(/\/agents\/[0-9a-f-]{36}$/);
    await expect(page).toHaveTitle(
      "Lead @ General - Agents | Agent Orchestrator",
    );
    await openSidebar(page, isMobile);
    await expect(agents).toHaveAttribute("aria-current", "page");

    await settings.click();
    await expect(page).toHaveURL(/\/settings\/models$/);
    await expect(
      page.getByRole("heading", { name: "Model providers" }),
    ).toBeVisible();
    await expect(page).toHaveTitle(
      "Model providers - Settings | Agent Orchestrator",
    );

    await openSidebar(page, isMobile);
    await expect(settings).toHaveAttribute("aria-current", "page");
    await expect(mainNav(page).locator("[aria-current=page]")).toHaveCount(1);
    await expect(agents).not.toHaveAttribute("aria-current", "page");

    await page.goto("/inbox?scope=%5B%22general%22%5D");
    await expect(page).toHaveURL(/\/agents\?/);
    const search = new URL(page.url()).searchParams;
    expect(JSON.parse(search.get("states") ?? "null")).toEqual(["attention"]);
    expect(JSON.parse(search.get("scope") ?? "null")).toEqual(["general"]);

    await page.goto("/messages");
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
  });

  test(
    "collapses on desktop only by request and remembers the choice",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-open", testInfo));
      await page.goto("/settings/models");
      await waitForHydration(page);

      await expect(desktopSidebar(page)).toHaveAttribute(
        "data-state",
        "expanded",
      );
      await expect(sidebarTrigger(page)).toBeHidden();
      for (const key of ["Control+b", "Meta+b"]) {
        await page.keyboard.press(key);
        await expect(desktopSidebar(page)).toHaveAttribute(
          "data-state",
          "expanded",
        );
      }
      await expect(mainNav(page).getByText("Agents")).toBeVisible();
      const collapse = page.getByRole("button", { name: "Collapse sidebar" });
      const expand = page.getByRole("button", { name: "Expand sidebar" });
      await collapse.press("Enter");
      await expect(expand).toBeFocused();
      await expect(expand).toHaveAttribute("aria-expanded", "false");
      await expect(mainNav(page).getByText("Agents")).toBeHidden();
      await page.reload();
      await expect(expand).toBeVisible();
      const settings = mainNav(page).getByRole("link", { name: "Settings" });
      await expect(settings).toHaveAttribute("aria-current", "page");
      await settings.focus();
      await expect(
        page.getByRole("tooltip", { name: "Settings" }),
      ).toBeVisible();
      await page.setViewportSize({ width: 390, height: 844 });
      await sidebarTrigger(page).click();
      await expect(mainNav(page).getByText("Agents")).toBeVisible();
      await mainNav(page).getByRole("link", { name: "Agents" }).click();
      await expect(page).toHaveURL(/\/agents$/);
      await page.setViewportSize({ width: 1280, height: 800 });
      await expand.press("Space");
      await expect(collapse).toBeFocused();
      await expect(collapse).toHaveAttribute("aria-expanded", "true");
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
    await expect(sheet.getByRole("link", { name: "Agents" })).toBeFocused();
    for (const name of [
      "Scopes",
      "Skills",
      "Triggers",
      "Monitoring",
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

      const settings = mainNav(page).getByRole("link", { name: "Settings" });
      const userMenu = page.getByRole("button", { name: /frame-keyboard/ });

      await mainNav(page).getByRole("link", { name: "Agents" }).focus();
      for (const name of ["Scopes", "Skills", "Triggers", "Monitoring"]) {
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
      await expect(page).toHaveURL(/\/signin\?redirectUrl=agents$/);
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
    await expect(page).toHaveURL(/\/signin\?redirectUrl=agents$/);

    await page.goBack();
    await expect(page).toHaveURL(/\/signin\?redirectUrl=agents$/);
    await expect(
      page.getByRole("button", { name: "Send Sign-In Code" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/signin\?redirectUrl=agents$/);
  });

  test(
    "opens the settings layout from /settings",
    { tag: "@desktop" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-settings", testInfo));

      await page.goto("/settings");
      await expect(page).toHaveURL(/\/settings\/models$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Model providers" }),
      ).toBeVisible();
      const settingsNav = page.getByRole("navigation", {
        name: "Settings sections",
      });
      const models = settingsNav.getByRole("link", {
        name: /^Model providers/,
      });
      const secrets = settingsNav.getByRole("link", { name: /^Raw secrets/ });
      await expect(models).toHaveAttribute("aria-current", "page");
      await expect(
        mainNav(page).getByRole("link", { name: "Settings", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        mainNav(page).getByRole("link", { name: "Model providers" }),
      ).toHaveCount(0);

      await secrets.click();
      await expect(page).toHaveURL(/\/settings\/secrets$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Raw secrets" }),
      ).toBeVisible();
      await expect(secrets).toHaveAttribute("aria-current", "page");
      await expect(models).not.toHaveAttribute("aria-current", "page");
      await expect(
        mainNav(page).getByRole("link", { name: "Settings", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        mainNav(page).getByRole("link", { name: "Raw secrets", exact: true }),
      ).toHaveCount(0);

      await mainNav(page).getByRole("link", { name: "Skills" }).click();
      await expect(page).toHaveURL(/\/skills$/);
      await expect(secrets).toHaveCount(0);
    },
  );

  test(
    "keeps local settings links out of the main navigation sheet",
    { tag: "@mobile" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("frame-settings-sheet", testInfo));

      await page.goto("/settings/models");
      await waitForHydration(page);
      await sidebarTrigger(page).click();
      const sheet = page.getByRole("dialog", { name: "Navigation" });
      await expect(
        sheet.getByRole("link", { name: "Settings", exact: true }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        sheet.getByRole("link", { name: "Model providers", exact: true }),
      ).toHaveCount(0);
      await expect(
        sheet.getByRole("link", { name: "Raw secrets", exact: true }),
      ).toHaveCount(0);
      await sheet.getByRole("link", { name: "Settings", exact: true }).tap();
      await expect(sheet).toBeHidden();
      await expect(
        page.getByRole("heading", { name: "Model providers", exact: true }),
      ).toBeVisible();
    },
  );

  test(
    "navigates settings sections from their mobile menu",
    { tag: "@mobile" },
    async ({ page }, testInfo) => {
      await signIn(page, uniqueEmail("settings-section-menu", testInfo));
      await page.goto("/settings/models");
      await waitForHydration(page);
      const trigger = page.getByRole("button", {
        name: "Settings sections",
        exact: true,
      });
      await expect(trigger).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "Settings sections" }),
      ).toHaveCount(0);
      await trigger.tap();
      const sheet = page.getByRole("dialog", { name: "Settings", exact: true });
      await expect(sheet).toBeVisible();
      await expect(
        sheet.getByRole("link", { name: /^Model providers/ }),
      ).toHaveAttribute("aria-current", "page");
      await sheet.getByRole("link", { name: /^Raw secrets/ }).tap();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(/\/settings\/secrets$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Raw secrets" }),
      ).toBeVisible();
      await trigger.tap();
      await expect(
        sheet.getByRole("link", { name: /^Raw secrets/ }),
      ).toHaveAttribute("aria-current", "page");
      await expect(
        sheet.getByRole("link", { name: /^Model providers/ }),
      ).not.toHaveAttribute("aria-current", "page");
      await sheet.getByRole("link", { name: /^Integrations/ }).tap();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(/\/settings\/integrations$/);
      await expect(
        page.getByRole("heading", { level: 1, name: "Integrations" }),
      ).toBeVisible();
    },
  );

  test("sends a signed-out visitor to sign in", async ({ page }) => {
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/signin\?redirectUrl=settings%2Fmodels$/);
    await expect(
      page.getByRole("button", { name: "Send Sign-In Code" }),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/signin\?redirectUrl=settings%2Fmodels$/);

    await page.goto("/settings/models?tab=pools#strong");
    await expect(page).toHaveURL(
      /\/signin\?redirectUrl=settings%2Fmodels%3Ftab%3Dpools%23strong$/,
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

test("keeps Settings usable at intermediate widths @desktop", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await signIn(page, uniqueEmail("settings-intermediate", testInfo));
  await page.goto("/settings/models");
  await waitForHydration(page);
  await expect(
    page.getByRole("navigation", { name: "Settings sections" }),
  ).toBeHidden();
  await page
    .getByRole("button", { name: "Settings sections", exact: true })
    .click();
  const sections = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(sections).toBeVisible();
  await sections.getByRole("link", { name: /Raw secrets/ }).click();
  await expect(sections).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Raw secrets", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
