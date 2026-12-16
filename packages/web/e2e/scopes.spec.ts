import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

test("builds a scope tree, moves an agent and deletes an empty scope @desktop", async ({
  page,
}) => {
  const suffix = uniqueSuffix();
  const team = `Team ${suffix}`;
  const renamed = `Platform ${suffix}`;
  const agent = `Scoped ${suffix}`;
  await signIn(page, "scopes", "scopes");
  await expect(
    page.getByRole("heading", { name: "Organization", level: 1 }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add scope" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(team);
  await page.getByRole("button", { name: "Create scope" }).click();
  await expect(
    page.getByRole("heading", { name: team, level: 1 }),
  ).toBeVisible();
  const tree = page.getByRole("navigation", { name: "Scope tree" });
  await expect(
    tree.getByRole("link", { name: new RegExp(team) }),
  ).toBeVisible();

  await expect(
    page
      .getByRole("region", { name: "History", exact: true })
      .getByText("Created this scope."),
  ).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Rename or change color" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(renamed);
  await page.getByRole("dialog").getByText("Teal", { exact: true }).click();
  await page.getByRole("button", { name: "Save scope" }).click();
  await expect(
    page.getByRole("heading", { name: renamed, level: 1 }),
  ).toBeVisible();

  await page.goto("/agents");
  await page.getByRole("button", { name: "Create agent" }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Name").fill(agent);
  await expect(
    create.getByRole("combobox", { name: "Scope", exact: true }),
  ).toBeEnabled();
  await create.getByRole("combobox", { name: "Scope", exact: true }).click();
  await page
    .getByRole("combobox", { name: "Search scopes", exact: true })
    .fill(renamed);
  await page
    .getByRole("option", { name: `${renamed}, Organization`, exact: true })
    .click();
  await expect(
    create.getByRole("combobox", { name: "Scope", exact: true }),
  ).toContainText(renamed);
  await create.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("heading", { name: agent })).toBeVisible();

  await page.getByRole("link", { name: renamed }).click();
  await expect(
    page.getByRole("heading", { name: renamed, level: 1 }),
  ).toBeVisible();
  const members = page.getByRole("list", { name: `Agents in ${renamed}` });
  await expect(members.getByText(agent)).toBeVisible();
  await members.getByRole("button", { name: `Actions for ${agent}` }).click();
  await page.getByRole("menuitem", { name: "Allow managing scope" }).click();
  await expect(
    page
      .getByRole("region", { name: "History", exact: true })
      .getByText(`Gave Manages scope to ${agent}.`),
  ).toBeVisible();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete scope" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(
    dialog.getByText("Agents, archived ones included"),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Delete scope" }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Keep it" }).click();

  await members.getByRole("button", { name: `Actions for ${agent}` }).click();
  await page.getByRole("menuitem", { name: "Move to scope…" }).click();
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Scope", exact: true })
    .click();
  await page.getByRole("option", { name: "Organization", exact: true }).click();
  await page.getByRole("button", { name: "Move agent" }).click();
  await expect(members).toBeHidden();

  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete scope" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete scope" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Organization", level: 1 }),
  ).toBeVisible();
  await expect(
    tree.getByRole("link", { name: new RegExp(renamed) }),
  ).toBeHidden();
});

test("opens scope details and keeps actions usable on narrow screens @mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "scopes-mobile", "agents");
  const longAgentName = `${"A".repeat(47)}${Date.now().toString()}`;
  await page.getByRole("button", { name: "Create agent" }).tap();
  const agentDialog = page.getByRole("dialog");
  await agentDialog.getByLabel("Name", { exact: true }).fill(longAgentName);
  await agentDialog.getByRole("button", { name: "Create agent" }).tap();
  await expect(
    page.getByRole("heading", { name: longAgentName, exact: true }),
  ).toBeVisible();
  await page.goto("/scopes");
  await page
    .getByRole("navigation", { name: "Scope tree" })
    .getByRole("link", { name: /Organization/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Organization", level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "Agents in Organization", exact: true })
      .getByRole("link", { name: longAgentName, exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "Add scope", exact: true }).tap();
  const name = `Mobile ${uniqueSuffix()}`;
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await expect(dialog.getByLabel("Slug", { exact: true })).not.toHaveValue("");
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await dialog.getByRole("button", { name: "Create scope" }).tap();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Rename or change color" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page
      .getByRole("region", { name: "Resources" })
      .getByRole("link", { name: /^Secrets/ }),
  ).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(390);
  await page.getByRole("link", { name: "All scopes", exact: true }).click();
  await expect(
    page.getByRole("navigation", { name: "Scope tree" }),
  ).toBeVisible();
});

test("moves a scope after a review and keeps its link @desktop", async ({
  page,
}) => {
  const suffix = uniqueSuffix(),
    parent = `Group ${suffix}`,
    name = `Archive ${suffix}`;
  await signIn(page, "scope-move", "scopes");
  const menu = page.getByRole("button", { name: "More actions" });
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "Move scope" })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  for (const label of [parent, name]) {
    await page.goto("/scopes");
    await page.getByRole("button", { name: "Add scope" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill(label);
    await page.getByRole("button", { name: "Create scope" }).click();
    await expect(
      page.getByRole("heading", { name: label, level: 1 }),
    ).toBeVisible();
  }
  const url = page.url();
  await menu.click();
  await page.getByRole("menuitem", { name: "Move scope" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "New parent" }).click();
  await page.getByRole("combobox", { name: "Search scopes" }).fill(parent);
  await page
    .getByRole("option", { name: `${parent}, Organization`, exact: true })
    .click();
  await dialog.getByRole("button", { name: "Move scope" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("region", { name: "History", exact: true }),
  ).toContainText(`to ${parent}`);
  await expect(page).toHaveURL(url);
});
