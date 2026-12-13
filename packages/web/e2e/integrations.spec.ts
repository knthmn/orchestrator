import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

test("opens a named connection on its own page and keeps entered credentials write-only", async ({
  page,
}) => {
  const scope = `Connections ${uniqueSuffix()}`;
  const name = `Release ${uniqueSuffix()}`;
  await signIn(page, "connections", "scopes/organization");
  await page.getByRole("button", { name: "Add scope", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(scope);
  await dialog.getByRole("button", { name: "Create scope" }).click();
  await expect(
    page.getByRole("heading", { name: scope, level: 1 }),
  ).toBeVisible();
  await page.goto("/settings/integrations");
  await page.getByRole("button", { name: "New integration" }).click();
  await chooseOption(
    page,
    dialog.getByLabel("Service", { exact: true }),
    "GitHub",
  );
  await dialog.getByLabel("Connection name").fill(name);
  await dialog.getByLabel("Owner scope").click();
  await page.getByRole("option", { name: new RegExp(scope) }).click();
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
  await page
    .getByRole("button", { name: `Edit command access for ${scope}` })
    .click();
  await expect(dialog.getByText(/print it into the transcript/)).toBeVisible();
  await dialog.getByRole("checkbox", { name: "Allow command access" }).check();
  await dialog.getByRole("button", { name: "Save access" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Scope access" }),
  ).toContainText("Granted directly");
  await page
    .getByRole("button", { name: "Edit connection", exact: true })
    .click();
  await expect(field).toHaveValue("");
  await expect(page.getByText("synthetic-test-value")).toHaveCount(0);
});
