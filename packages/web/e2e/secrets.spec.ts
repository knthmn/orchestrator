import test, { type Locator, type Page } from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";

const expect = test.expect;

async function activateGrantControl(
  page: Page,
  control: Locator,
  touch: boolean,
  key = "Enter",
) {
  if (touch) await control.tap();
  else {
    await control.focus();
    await page.keyboard.press(key);
  }
}

async function expectGrantTarget(control: Locator, touch: boolean) {
  const box = await control.boundingBox();
  if (box === null) throw new Error("Missing grant control bounds");
  const minimum = touch ? 44 : 24;
  expect(box.height).toBeGreaterThanOrEqual(minimum);
  expect(box.width).toBeGreaterThanOrEqual(minimum);
}

test("creates a secret, sets a value that is never shown, and deletes it", async ({
  page,
  isMobile,
}, testInfo) => {
  const key = `token-${testInfo.project.name.replaceAll(" ", "-")}-${Date.now().toString()}`;
  const value = `value-${Date.now().toString()}`;
  await signIn(page, "secrets", "settings/secrets");
  await expect(
    page.getByRole("heading", { name: "Raw secrets" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New secret" }).click();
  const create = page.getByRole("dialog");
  await chooseOption(
    page,
    create.getByRole("combobox", { name: "Scope", exact: true }),
    "General",
  );
  await create.getByLabel("Key").fill(key);
  await create.getByLabel("Description").fill("A test token");
  await chooseOption(
    page,
    create.getByRole("combobox", { name: "Agents that can use it" }),
    "Lead, Team lead, General",
  );
  await page.keyboard.press("Escape");
  await create.getByRole("button", { name: "Create secret" }).click();
  await expect(create).toBeHidden();
  const row = page.getByRole("row").filter({ hasText: key });
  await expect(row.getByText("Needs value", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "View usage" }).click();
  const usage = page.getByRole("dialog", { name: `Usage of ${key}` });
  await expect(
    usage.getByRole("link", { name: "Lead", exact: true }),
  ).toHaveAttribute("href", /\/agents\/[0-9a-f-]{36}$/);
  await usage
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  await expect(usage).toBeHidden();

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  const editor = page.getByRole("dialog", { name: `Edit ${key}` });
  const history = editor.getByRole("button", { name: /Grant history/ });
  await activateGrantControl(page, history, isMobile);
  const details = editor.getByRole("button", {
    name: "Grant details for Lead",
    exact: true,
  });
  await expect(details).toBeVisible();
  for (const control of [history, details]) {
    await expectGrantTarget(control, isMobile);
  }
  await activateGrantControl(page, details, isMobile);
  const grant = editor.getByRole("region", {
    name: "Grant details for Lead",
    exact: true,
  });
  await expect(grant).toBeFocused();
  await expect(grant.getByText(/Granted by/)).toBeVisible();
  await expect(grant.locator("time")).toHaveAttribute("datetime", /T/);
  const closeDetails = editor.getByRole("button", {
    name: "Close grant details",
    exact: true,
  });
  await expectGrantTarget(closeDetails, isMobile);
  await activateGrantControl(page, closeDetails, isMobile, "Space");
  await expect(details).toBeFocused();
  await editor.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toBeHidden();

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Set value", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Value").fill(value);
  await page.getByRole("button", { name: "Save value" }).click();
  await expect(row.getByText("Set", { exact: true })).toBeVisible();

  await page.reload();
  await expect(row.getByText("Set", { exact: true })).toBeVisible();
  expect(await page.content()).not.toContain(value);

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Delete value" }).click();
  await page.getByRole("button", { name: "Delete value" }).click();
  await expect(row.getByText("Needs value", { exact: true })).toBeVisible();

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Delete secret" }).click();
  await page.getByRole("button", { name: "Delete secret" }).click();
  await expect(row).toHaveCount(0);
});
