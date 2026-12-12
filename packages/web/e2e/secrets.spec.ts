import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";

const expect = test.expect;

test("creates a secret, sets a value that is never shown, and deletes it", async ({
  page,
}, testInfo) => {
  const key = `token-${testInfo.project.name.replaceAll(" ", "-")}-${Date.now().toString()}`;
  const value = `value-${Date.now().toString()}`;
  await signIn(page, "secrets", "settings/secrets");
  await expect(page.getByRole("heading", { name: "Secrets" })).toBeVisible();

  await page.getByRole("button", { name: "New secret" }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Key").fill(key);
  await create.getByLabel("Description").fill("A test token");
  await chooseOption(
    page,
    create.getByRole("combobox", { name: "Agents that can use it" }),
    "Lead, Team lead, Organization",
  );
  await page.keyboard.press("Escape");
  await create.getByRole("button", { name: "Create secret" }).click();
  await expect(create).toBeHidden();
  const row = page.getByRole("listitem").filter({ hasText: key });
  await expect(row.getByText("Needs value", { exact: true })).toBeVisible();
  await expect(row.getByText("Used by", { exact: true })).toBeVisible();
  await expect(
    row.getByRole("link", { name: "Lead", exact: true }),
  ).toHaveAttribute("href", /\/agents\/[0-9a-f-]{36}$/);

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Set value", exact: true }).click();
  await page.getByRole("dialog").getByLabel("Value").fill(value);
  await page.getByRole("button", { name: "Save value" }).click();
  await expect(row).toContainText("Value set");
  await expect(row.locator("time")).toHaveAttribute("datetime", /T/);

  await page.reload();
  await expect(row).toContainText("Value set");
  await expect(row.locator("time")).toHaveAttribute("datetime", /T/);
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
