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
  await signIn(page, "connections", "scopes");
  const dialog = page.getByRole("dialog");
  await page
    .getByRole("navigation", { name: "Scopes" })
    .getByRole("button", { name: "New", exact: true })
    .click();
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
  await chooseOption(page, dialog.getByLabel("Owner scope"), scope);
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
  const row = table.getByRole("row").filter({ hasText: name });
  await expect(row.getByRole("link", { name: new RegExp(name) })).toBeVisible();
  await row.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\/[\da-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  const access = page.getByRole("region", { name: "Access" });
  await expect(access).toContainText(`Every agent of ${scope}`);
  await expect(access).toContainText("Not granted");
  await access.getByRole("button", { name: "Grant", exact: true }).click();
  await expect(dialog).toContainText(
    `Agents of ${scope} can run commands as this connection.`,
  );
  await expect(dialog).toContainText("gh and Git share access");
  await expect(dialog).toContainText(
    "personal access token keeps its full permissions",
  );
  await expect(dialog).not.toContainText("short-lived");
  await dialog.getByRole("button", { name: "Grant access" }).click();
  await expect(dialog).toBeHidden();
  await expect(access).toContainText("Granted");
  await access.getByRole("button", { name: "Revoke", exact: true }).click();
  await expect(dialog.getByText(/copy the token/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Revoke access" }).click();
  await expect(dialog).toBeHidden();
  await expect(access).toContainText("Not granted");

  await page
    .getByRole("button", { name: "Edit connection", exact: true })
    .click();
  await expect(field).toHaveValue("");
  await expect(page.getByText("synthetic-test-value")).toHaveCount(0);
});
