import test, { type Page } from "@playwright/test";

import {
  type FakeEndpoint,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { getOtpFromEmail } from "./helpers/mailpit";
import { modelRow, openNewPool } from "./helpers/modelPools";
import { chooseOption } from "./helpers/select";
import { uniqueSuffix } from "./helpers/uniqueSuffix";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

async function signIn(page: Page, slug: string) {
  const email = `models-${slug}-${uniqueSuffix()}@example.com`;
  await page.goto("/signin?redirectUrl=settings/models");
  await waitForHydration(page);
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  await page.getByRole("textbox", { name: /email/i }).press("Enter");
  await expect(
    page.getByRole("button", { name: /verify and sign in/i }),
  ).toBeVisible();
  const otp = await getOtpFromEmail(email);
  await page.locator("input[data-slot='input-otp']").fill(otp);
  await page.getByRole("button", { name: /verify and sign in/i }).click();
  await expect(
    page.getByRole("heading", { name: "Model providers" }),
  ).toBeVisible();
}

test.describe("Model providers", () => {
  let endpoint: FakeEndpoint;

  test.beforeEach(async () => {
    endpoint = await startFakeEndpoint({ modelIds: ["llama", "qwen"] });
  });

  test.afterEach(async () => {
    await endpoint.close();
  });

  test("restores the pool page and search on Back @desktop", async ({
    page,
  }) => {
    const pools = Array.from({ length: 40 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      name: `Group ${String(i + 1)}`,
      isDefault: i === 0,
      agentCount: 0,
      entries: [],
      available: false,
    }));
    await page.route("**/api/rpc/modelPools/list", (route) =>
      route.fulfill({ json: { json: { pools } } }),
    );
    await signIn(page, "history");
    const tab = page.getByRole("tab", { name: /Model pools/ });
    await tab.click();
    const search = page.getByRole("searchbox", {
      name: "Search pools or models",
    });
    await search.fill("Group");
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText("Group 6", { exact: true })).toBeVisible();
    await page.getByRole("tab", { name: /Connections/ }).click();
    await expect(
      page.getByRole("button", { name: "Add connection" }),
    ).toBeVisible();
    await page.goBack();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(search).toHaveValue("Group");
    await expect(page.getByText("Group 6", { exact: true })).toBeVisible();
    await page.goBack();
    await expect(search).toHaveValue("Group");
    await expect(page.getByText("Group 1", { exact: true })).toBeVisible();
  });

  test("keeps tab labels and counts together at narrow widths and zoom", async ({
    page,
  }) => {
    await signIn(page, "headings");
    const suffix = uniqueSuffix();
    for (const label of ["Alpha", "Beta", "Gamma"]) {
      const name = `${label} ${suffix}`;
      await page.getByRole("button", { name: "Add connection" }).click();
      await page
        .getByRole("menuitem", { name: "OpenAI-compatible endpoint" })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Name").fill(name);
      await dialog.getByLabel("Base URL").fill(endpoint.baseUrl);
      await dialog.getByRole("button", { name: "Load models" }).click();
      await dialog.getByRole("button", { name: "llama" }).click();
      await dialog.getByRole("button", { name: "Save endpoint" }).click();
      await expect(dialog).toBeHidden();
    }
    await page.evaluate(() => document.fonts.ready);
    const tabs = [
      page.getByRole("tab", { name: /^Connections\s*\d+$/ }),
      page.getByRole("tab", { name: /^Model pools\s*\d+$/ }),
    ];
    async function checkTabs() {
      for (const tab of tabs) {
        await expect(tab).toBeVisible();
        const geometry = await tab.evaluate((element) => {
          const text = document.createTreeWalker(
            element,
            NodeFilter.SHOW_TEXT,
            {
              acceptNode: (node) =>
                node.textContent?.trim()
                  ? NodeFilter.FILTER_ACCEPT
                  : NodeFilter.FILTER_REJECT,
            },
          );
          const title = text.nextNode();
          const count = text.nextNode();
          if (
            title === null ||
            count === null ||
            element.parentElement === null
          )
            throw new Error("Missing tab content");
          const range = document.createRange();
          range.selectNodeContents(title);
          const lines = range.getClientRects().length;
          const titleRect = range.getBoundingClientRect();
          range.selectNodeContents(count);
          const countRect = range.getBoundingClientRect();
          return {
            lines,
            titleRight: titleRect.right,
            titleBottom: titleRect.bottom,
            countLeft: countRect.left,
            countTop: countRect.top,
            countRight: countRect.right,
            parentRight: element.parentElement.getBoundingClientRect().right,
            documentWidth: document.documentElement.scrollWidth,
            viewportWidth: window.innerWidth,
          };
        });
        expect(geometry.lines, JSON.stringify(geometry)).toBe(1);
        expect(geometry.titleRight).toBeLessThanOrEqual(geometry.countLeft);
        expect(geometry.titleBottom).toBeGreaterThan(geometry.countTop);
        expect(geometry.countRight).toBeLessThanOrEqual(geometry.parentRight);
        expect(geometry.documentWidth).toBeLessThanOrEqual(
          geometry.viewportWidth,
        );
      }
    }
    for (const width of [390, 768, 900, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await checkTabs();
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      document.body.style.zoom = "2";
    });
    await checkTabs();
  });

  test("moves header actions below the title at enlarged text sizes", async ({
    page,
  }) => {
    await signIn(page, "enlarged-heading");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "32px";
    });
    await page.evaluate(() => document.fonts.ready);
    for (const width of [390, 900]) {
      await page.setViewportSize({ width, height: 900 });
      const heading = page.getByRole("heading", {
        name: "Model providers",
        exact: true,
      });
      const geometry = await heading.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return {
          lines: range.getClientRects().length,
          bottom: element.getBoundingClientRect().bottom,
        };
      });
      expect(
        geometry.lines,
        `Title lines at ${String(width)}px`,
      ).toBeLessThanOrEqual(2);
      const action = await page
        .getByRole("button", { name: "Add connection" })
        .evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return { top: rect.top, right: rect.right };
        });
      expect(action.top).toBeGreaterThanOrEqual(geometry.bottom);
      expect(action.right).toBeLessThanOrEqual(width);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
  });

  test("adds, tests, edits and removes an endpoint", async ({
    page,
  }, testInfo) => {
    const slug = testInfo.project.name.toLowerCase().replace(/\s+/g, "-");
    const name = `Local ${slug} ${Date.now().toString()}`;
    await signIn(page, slug);

    await page.getByRole("button", { name: "Add connection" }).click();
    await page
      .getByRole("menuitem", { name: "OpenAI-compatible endpoint" })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Base URL").fill(endpoint.baseUrl);
    await dialog.getByRole("button", { name: "Load models" }).click();
    await dialog.getByRole("button", { name: "llama" }).click();
    await dialog.getByRole("button", { name: "Test endpoint" }).click();
    await expect(dialog.getByText(/answered in/)).toBeVisible();
    await dialog.getByRole("button", { name: "Save endpoint" }).click();
    await expect(dialog).toBeHidden();

    const row = await modelRow(page, "Connections", name);
    await expect(row).toContainText(/Capacity weight\s*1$/);

    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(dialog.getByText(/Without a key,/)).toBeVisible();
    await dialog.getByLabel("Capacity weight").fill("2.5");
    await dialog.getByLabel("API key (optional)").fill("e2e-key");
    await dialog.getByRole("button", { name: "Save endpoint" }).click();
    await expect(dialog).toBeHidden();
    await modelRow(page, "Connections", name);
    await expect(row).toContainText("2.5");
    await expect(row).not.toContainText("API key stored");
    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await expect(dialog.getByText(/A key is stored/)).toBeVisible();
    await expect(dialog.getByLabel("API key (optional)")).toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    expect(JSON.stringify(endpoint.requests)).not.toContain("e2e-key");

    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Remove connection" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await expect(row).toHaveCount(0);
  });

  test("sets a pool to an endpoint model", async ({ page }, testInfo) => {
    const slug = testInfo.project.name.toLowerCase().replace(/\s+/g, "-");
    const name = `Pool ${slug} ${Date.now().toString()}`;
    const poolName = `Fast ${slug} ${Date.now().toString()}`;
    await signIn(page, `pool-${slug}`);

    await page.getByRole("button", { name: "Add connection" }).click();
    await page
      .getByRole("menuitem", { name: "OpenAI-compatible endpoint" })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Base URL").fill(endpoint.baseUrl);
    await dialog.getByRole("button", { name: "Load models" }).click();
    await dialog.getByRole("button", { name: "qwen" }).click();
    await dialog.getByRole("button", { name: "Save endpoint" }).click();
    await expect(dialog).toBeHidden();

    await openNewPool(page);
    await dialog.getByLabel("Name").fill(poolName);
    await dialog.getByRole("button", { name: "Add model" }).click();
    await chooseOption(page, dialog.getByLabel("Connection of model 1"), name);
    await chooseOption(
      page,
      dialog.getByLabel("Model 1", { exact: true }),
      "qwen",
    );
    await dialog.getByRole("button", { name: "Save pool" }).click();
    await expect(dialog).toBeHidden();
    const poolRow = await modelRow(page, "Model pools", poolName);
    await expect(poolRow.getByText("qwen", { exact: true })).toBeVisible();
    await expect(poolRow.getByText(name, { exact: true })).toBeVisible();
    await expect(
      poolRow.getByText("No thinking", { exact: true }),
    ).toBeVisible();

    const row = await modelRow(page, "Connections", name);
    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Remove connection" }).click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await expect(row).toHaveCount(0);
    await modelRow(page, "Model pools", poolName);
    await expect(poolRow).toContainText("No available model");
    await expect(poolRow.getByText("qwen", { exact: true })).toHaveCount(0);
  });

  test("settings page has no WCAG AA violations", async ({
    page,
  }, testInfo) => {
    const slug = testInfo.project.name.toLowerCase().replace(/\s+/g, "-");
    await signIn(page, `a11y-${slug}`);

    const connections = page.getByRole("tab", { name: "Connections" });
    await expect(connections).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "New pool" })).toBeHidden();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await page.getByRole("tab", { name: "Model pools" }).click();
    await expect(page.getByRole("button", { name: "New pool" })).toBeEnabled();
    await expect(
      page.getByRole("button", { name: "Add connection" }),
    ).toBeHidden();
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

    await connections.click();
    await page.getByRole("button", { name: "Add connection" }).click();
    await page
      .getByRole("menuitem", { name: "OpenAI-compatible endpoint" })
      .click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .every((animation) => animation.playState !== "running"),
    );

    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
  });
});
