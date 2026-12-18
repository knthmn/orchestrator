import test from "@playwright/test";

import { signIn } from "./helpers/chat";

const expect = test.expect;

test("creates a secret, grants it, sets a value that is never shown, and deletes it", async ({
  page,
}, testInfo) => {
  const key = `token-${testInfo.project.name.replaceAll(" ", "-")}-${Date.now().toString()}`;
  const value = `value-${Date.now().toString()}`;
  await signIn(page, "secrets", "settings/secrets");
  await expect(
    page.getByRole("heading", { name: "Raw secrets" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New secret" }).click();
  const create = page.getByRole("dialog", { name: "New secret" });
  await create.getByLabel("Key").fill(key);
  await create.getByLabel("Description").fill("A test token");
  await create.getByRole("button", { name: "Create secret" }).click();
  await expect(create).toBeHidden();
  await expect(page.getByRole("heading", { name: key })).toBeVisible();
  await expect(page.getByText("Nobody can use this secret yet.")).toBeVisible();

  const access = page.getByRole("region", { name: /^Access/ });
  await access.getByRole("button", { name: "Add access" }).click();
  const grant = page.getByRole("dialog", { name: `Add access to ${key}` });
  await grant.getByRole("combobox", { name: "Scopes and agents" }).click();
  await page.getByRole("option", { name: /^General/ }).click();
  await page.keyboard.press("Escape");
  await grant.getByRole("button", { name: "Add access" }).click();
  await expect(grant).toBeHidden();
  await expect(
    access.getByRole("link", { name: "General", exact: true }),
  ).toHaveAttribute("href", /\/scopes\//);
  await expect(page.getByText("Granted to the scope General")).toBeVisible();

  await page.getByRole("button", { name: "Set value" }).click();
  await page.getByRole("dialog").getByLabel("Value").fill(value);
  await page.getByRole("button", { name: "Save value" }).click();
  await expect(
    page.getByRole("button", { name: "Replace value" }),
  ).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole("button", { name: "Replace value" }),
  ).toBeVisible();
  expect(await page.content()).not.toContain(value);

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete value" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete value" })
    .click();
  await expect(page.getByRole("button", { name: "Set value" })).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete secret" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete secret" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Raw secrets" }),
  ).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: key })).toHaveCount(0);
});
