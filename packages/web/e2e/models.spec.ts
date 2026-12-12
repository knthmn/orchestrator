import test, { type Page } from "@playwright/test";

import {
  type FakeEndpoint,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { getOtpFromEmail } from "./helpers/mailpit";
import { modelPoolRow, openNewPool } from "./helpers/modelPools";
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

  test("keeps section headings whole when space is available", async ({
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
    const heading = page.getByRole("heading", { name: /^Connections\s*\d+$/ });
    const measure = () =>
      heading.evaluate((element) => {
        const title = element.firstElementChild;
        const count = element.lastElementChild;
        if (title === null || count === null || element.parentElement === null)
          throw new Error("Missing section heading content");
        const range = document.createRange();
        range.selectNodeContents(title);
        const titleRect = title.getBoundingClientRect();
        const countRect = count.getBoundingClientRect();
        const parentRect = element.parentElement.getBoundingClientRect();
        return {
          lines: range.getClientRects().length,
          titleRight: titleRect.right,
          titleBottom: titleRect.bottom,
          countLeft: countRect.left,
          countTop: countRect.top,
          countRight: countRect.right,
          parentRight: parentRect.right,
          documentWidth: document.documentElement.scrollWidth,
          viewportWidth: window.innerWidth,
        };
      });
    for (const width of [390, 768, 900, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(heading).toBeVisible();
      const geometry = await measure();
      expect(geometry.lines, JSON.stringify({ width, ...geometry })).toBe(1);
      expect(geometry.titleRight).toBeLessThanOrEqual(geometry.countLeft);
      expect(geometry.countRight).toBeLessThanOrEqual(geometry.parentRight);
      expect(geometry.documentWidth).toBeLessThanOrEqual(
        geometry.viewportWidth,
      );
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      document.body.style.zoom = "2";
    });
    const enlarged = await measure();
    expect(enlarged.lines, JSON.stringify(enlarged)).toBe(1);
    expect(enlarged.titleBottom).toBeLessThanOrEqual(enlarged.countTop);
    expect(enlarged.countRight).toBeLessThanOrEqual(enlarged.parentRight);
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

    const row = page.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("No API key");

    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Edit" }).click();
    await dialog.getByLabel("API key (optional)").fill("e2e-key");
    await dialog.getByRole("button", { name: "Save endpoint" }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("API key stored");
    expect(JSON.stringify(endpoint.requests)).not.toContain("e2e-key");

    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Remove connection" }).click();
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
    const poolRow = modelPoolRow(page, poolName);
    await expect(poolRow.getByText("qwen", { exact: true })).toBeVisible();
    await expect(
      poolRow
        .getByText("Connection", { exact: true })
        .locator("..")
        .locator("dd"),
    ).toHaveText(name);
    await expect(
      poolRow
        .getByText("Thinking level", { exact: true })
        .locator("..")
        .locator("dd"),
    ).toHaveText("No thinking");

    const row = page.getByRole("listitem").filter({ hasText: name }).first();
    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Remove connection" }).click();
    await expect(poolRow).toContainText("No available model");
    await expect(poolRow).toContainText("No models");
  });

  test("settings page has no WCAG AA violations", async ({
    page,
  }, testInfo) => {
    const slug = testInfo.project.name.toLowerCase().replace(/\s+/g, "-");
    await signIn(page, `a11y-${slug}`);

    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);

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
