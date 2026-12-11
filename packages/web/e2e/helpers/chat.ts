import test, { type Browser, type Page } from "@playwright/test";

import { getOtpFromEmail } from "./mailpit";
import { chooseOption } from "./select";
import { uniqueSuffix } from "./uniqueSuffix";
import { waitForHydration } from "./waitForHydration";

const expect = test.expect;

export async function signIn(page: Page, slug: string, redirectUrl: string) {
  const email = `chat-${slug}-${uniqueSuffix()}@example.com`;
  await page.goto(`/signin?redirectUrl=${redirectUrl}`);
  await waitForHydration(page);
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  await page.getByRole("textbox", { name: /email/i }).press("Enter");
  await expect(
    page.getByRole("button", { name: /verify and sign in/i }),
  ).toBeVisible();
  const otp = await getOtpFromEmail(email);
  await page.locator("input[data-slot='input-otp']").fill(otp);
  await page.getByRole("button", { name: /verify and sign in/i }).click();
}

export async function openAgent(page: Page, name: string) {
  await page
    .getByRole("table", { name: "Agents" })
    .getByRole("link", { name, exact: true })
    .click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

export async function useEndpointAsDefaultPool(
  browser: Browser,
  baseUrl: string,
) {
  const page = await browser.newPage();
  const name = `Fake endpoint ${Date.now().toString()}`;
  await signIn(page, "setup", "settings/models");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page
    .getByRole("menuitem", { name: "OpenAI-compatible endpoint" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Base URL").fill(baseUrl);
  await dialog.getByRole("button", { name: "Load models" }).click();
  await dialog.getByRole("button", { name: "echo" }).click();
  await dialog.getByRole("button", { name: "Save endpoint" }).click();
  await expect(dialog).toBeHidden();
  const defaultRow = page
    .getByRole("region", { name: "Model pools" })
    .getByRole("row")
    .filter({ has: page.getByText("Default", { exact: true }) })
    .first();
  await defaultRow.getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  const remove = dialog.getByRole("button", { name: /^Remove model/ });
  while ((await remove.count()) > 0) await remove.first().click();
  await dialog.getByRole("button", { name: "Add model" }).click();
  await chooseOption(page, dialog.getByLabel("Connection of model 1"), name);
  await chooseOption(
    page,
    dialog.getByLabel("Model 1", { exact: true }),
    "echo",
  );
  await dialog.getByRole("button", { name: "Save pool" }).click();
  await expect(dialog).toBeHidden();
  await page.close();
}

export async function send(page: Page, text: string) {
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
}
