import test from "@playwright/test";

import { signIn } from "./helpers/chat";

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
  await create.getByRole("checkbox", { name: "Lead" }).check();
  await create.getByRole("button", { name: "Create secret" }).click();
  const row = page.getByRole("listitem").filter({ hasText: key });
  await expect(row.getByText("No value")).toBeVisible();
  await expect(row.getByText("Used by Lead")).toBeVisible();

  await row.getByRole("button", { name: "Set value" }).click();
  await page.getByRole("dialog").getByLabel("Value").fill(value);
  await page.getByRole("button", { name: "Save value" }).click();
  await expect(row.getByText(/Value set on/)).toBeVisible();

  await page.reload();
  await expect(row.getByText(/Value set on/)).toBeVisible();
  expect(await page.content()).not.toContain(value);

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Delete value" }).click();
  await page.getByRole("button", { name: "Delete value" }).click();
  await expect(row.getByText("No value")).toBeVisible();

  await row.getByRole("button", { name: `Actions for ${key}` }).click();
  await page.getByRole("menuitem", { name: "Delete secret" }).click();
  await page.getByRole("button", { name: "Delete secret" }).click();
  await expect(row).toHaveCount(0);
});
