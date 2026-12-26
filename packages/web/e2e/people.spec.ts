import test, { type Locator } from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

async function accountIdInput(dialog: Locator) {
  const byId = dialog.getByRole("button", { name: "Enter an ID instead" });
  const input = dialog.getByLabel("Account ID");
  await expect(byId.or(input)).toBeVisible();
  if (await byId.isVisible()) await byId.click();
  return input;
}

test("links an account by its ID on your own page and removes it", async ({
  page,
}) => {
  const handle = `sample-${uniqueSuffix()}`;
  await signIn(page, "people", "settings/people");
  const people = page.getByRole("table", { name: "People" });
  const own = people.getByRole("row").nth(1);
  await expect(own).toContainText("(you)");
  await expect(own).toContainText("None");
  await own.getByRole("link").click();
  await expect(page).toHaveURL(/\/settings\/people\/[^/]+$/);

  await page.getByRole("button", { name: "Link account" }).click();
  const dialog = page.getByRole("dialog", { name: "Link account" });
  await chooseOption(page, dialog.getByLabel("Service"), "Notion");
  const input = await accountIdInput(dialog);
  await input.fill(`id-${handle}`);
  await dialog.getByLabel("Handle (optional)").fill(handle);
  await dialog.getByRole("button", { name: "Link to me" }).click();
  await expect(dialog).toBeHidden();
  const accounts = page.getByRole("table", { name: "Linked accounts" });
  await expect(accounts).toContainText(handle);

  await page.goto(`/settings/people?q=${handle}`);
  await expect(people.getByRole("row")).toHaveCount(2);
  await expect(own).toContainText("1 account");
  await own.getByRole("link").click();
  await page.getByRole("button", { name: `Remove ${handle}` }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Remove account" })
    .click();
  await expect(page.getByText("No linked accounts.")).toBeVisible();
});
