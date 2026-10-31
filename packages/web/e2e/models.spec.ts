import test, { type Page } from "@playwright/test";

import {
  type FakeEndpoint,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { getOtpFromEmail } from "./helpers/mailpit";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

async function signIn(page: Page, slug: string) {
  const email = `models-${slug}-${Date.now().toString()}@example.com`;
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
