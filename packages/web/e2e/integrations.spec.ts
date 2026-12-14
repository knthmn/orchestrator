import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

test("opens a named connection on its own page and keeps entered credentials write-only", async ({
  page,
}) => {
  const scope = `Connections ${uniqueSuffix()}`;
  const child = `Build ${uniqueSuffix()}`;
  const name = `Release ${uniqueSuffix()}`;
  await signIn(page, "connections", "scopes/organization");
  const dialog = page.getByRole("dialog");
  for (const name of [scope, child]) {
    await page.getByRole("button", { name: "Add scope", exact: true }).click();
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByRole("button", { name: "Create scope" }).click();
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  }
  await page.goto("/settings/integrations");
  await page.getByRole("button", { name: "New integration" }).click();
  await chooseOption(
    page,
    dialog.getByLabel("Service", { exact: true }),
    "GitHub",
  );
  await dialog.getByLabel("Connection name").fill(name);
  await dialog.getByLabel("Owner scope").click();
  await page.getByRole("option", { name: new RegExp(`^${scope}`) }).click();
  await chooseOption(
    page,
    dialog.getByLabel("Authentication"),
    "Personal access token",
  );
  const field = dialog.getByLabel("Personal access token", { exact: true });
  await expect(field).toHaveAttribute("type", "password");
  await field.fill("synthetic-test-value");
  await dialog.getByRole("button", { name: "Create integration" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("searchbox", { name: "Search integrations" }).fill(name);
  const table = page.getByRole("table", { name: "Integrations" });
  await expect(
    table.getByRole("link", { name: new RegExp(name) }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Scope access" })).toHaveCount(
    0,
  );
  await table.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\/[\da-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Scope access" }),
  ).toBeVisible();
  const access = page.getByRole("region", { name: "Scope access" });
  const add = (scopeName: string) =>
    access.getByRole("button", {
      name: `Add direct grant for ${scopeName}`,
      exact: true,
    });
  const remove = (scopeName: string) =>
    access.getByRole("button", {
      name: `Revoke direct grant for ${scopeName}`,
      exact: true,
    });
  const childRow = access
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: child, exact: true }) });
  const grant = dialog.getByRole("button", {
    name: "Grant direct access",
    exact: true,
  });
  await add(scope).click();
  await expect(dialog).toContainText("gh and Git share access");
  await expect(dialog).toContainText(
    "personal access token keeps its full permissions",
  );
  await expect(dialog).not.toContainText("short-lived");
  await expect(dialog).toContainText(
    "copy the token even when its output is redacted",
  );
  await expect(dialog.getByText(/descendants.*this connection/i)).toBeVisible();
  await grant.click();
  await expect(childRow).toContainText(`Inherited from ${scope}`);
  await expect(childRow).not.toContainText("Granted directly");
  await expect(remove(child)).toHaveCount(0);
  await add(child).click();
  await grant.click();
  await expect(childRow).toContainText("Granted directly");
  await expect(childRow).toContainText(`Inherited from ${scope}`);
  await remove(scope).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText(scope);
  await expect(confirm).toContainText(name);
  await expect(confirm).toContainText(/descendants.*this connection/i);
  await expect(confirm.getByText(/copy the token/)).toHaveCount(0);
  await confirm
    .getByRole("button", { name: "Revoke direct grant", exact: true })
    .click();
  await expect(confirm).toBeHidden();
  await expect(add(scope)).toBeVisible();
  await expect(childRow).toContainText("Granted directly");
  await expect(childRow).not.toContainText(`Inherited from ${scope}`);
  await page
    .getByRole("button", { name: "Edit connection", exact: true })
    .click();
  await expect(field).toHaveValue("");
  await expect(page.getByText("synthetic-test-value")).toHaveCount(0);
});
