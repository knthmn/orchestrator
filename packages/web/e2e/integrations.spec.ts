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
  const actions = (scopeName: string) =>
    access.getByRole("button", {
      name: `Command grant actions for ${scopeName}`,
      exact: true,
    });
  const childRow = access
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: child, exact: true }) });
  const grant = dialog.getByRole("button", {
    name: "Grant direct access",
    exact: true,
  });
  await expect(childRow).toContainText("Native tools not available here");
  await expect(add(child)).toHaveCount(0);
  await access.getByRole("button", { name: "Edit native access" }).click();
  await chooseOption(
    page,
    dialog.getByLabel("Native tools available in"),
    "Include child scopes",
  );
  await expect(
    dialog.getByRole("listitem").filter({ hasText: child }),
  ).toContainText("Gains native tools");
  await dialog.getByRole("button", { name: "Save access" }).click();
  await expect(add(child)).toBeVisible();
  await add(scope).click();
  await expect(dialog).toContainText("gh and Git share access");
  await expect(dialog).toContainText(
    "personal access token keeps its full permissions",
  );
  await expect(dialog).not.toContainText("short-lived");
  await expect(dialog).toContainText(
    "copy the token even when its output is redacted",
  );
  await expect(dialog.getByLabel("Command grant applies to")).toContainText(
    "This scope only",
  );
  await grant.click();
  await expect(childRow).toContainText("Not granted");
  await actions(scope).click();
  await page.getByRole("menuitem", { name: "Edit command grant" }).click();
  await chooseOption(
    page,
    dialog.getByLabel("Command grant applies to"),
    "Include child scopes",
  );
  await expect(
    dialog.getByRole("listitem").filter({ hasText: child }),
  ).toContainText("Gains command access");
  await dialog.getByRole("button", { name: "Save access" }).click();
  await expect(childRow).toContainText(`Inherited from ${scope}`);
  await expect(actions(child)).toHaveCount(0);
  await add(child).click();
  await grant.click();
  await expect(childRow).toContainText("Direct · this scope only");
  await expect(childRow).toContainText(`Inherited from ${scope}`);
  await actions(scope).click();
  await page.getByRole("menuitem", { name: "Revoke direct grant" }).click();
  await expect(dialog).toContainText(scope);
  await expect(dialog).toContainText(name);
  await expect(
    dialog.getByRole("listitem").filter({ hasText: child }),
  ).toContainText(`Keeps command access through ${child}`);
  await expect(dialog.getByText(/copy the token/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Revoke direct grant" }).click();
  await expect(dialog).toBeHidden();
  await expect(add(scope)).toBeVisible();
  await expect(childRow).toContainText("Direct · this scope only");
  await expect(childRow).not.toContainText(`Inherited from ${scope}`);
  await page
    .getByRole("button", { name: "Edit connection", exact: true })
    .click();
  await expect(field).toHaveValue("");
  await expect(page.getByText("synthetic-test-value")).toHaveCount(0);
});
