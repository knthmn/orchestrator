import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";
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
  await expect(page.getByRole("heading", { name: "Scopes" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Organization", level: 2 }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add scope below" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(team);
  await page.getByRole("button", { name: "Create scope" }).click();
  await expect(
    page.getByRole("heading", { name: team, level: 2 }),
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

  await page.getByRole("button", { name: "Rename" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill(renamed);
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(
    page.getByRole("heading", { name: renamed, level: 2 }),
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
    page.getByRole("heading", { name: renamed, level: 2 }),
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

  await page.getByRole("button", { name: "Delete scope" }).click();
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
  await chooseOption(
    page,
    page.getByRole("dialog").getByLabel("Scope"),
    "Organization",
  );
  await page.getByRole("button", { name: "Move agent" }).click();
  await expect(members).toBeHidden();

  await page.getByRole("button", { name: "Delete scope" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete scope" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Organization", level: 2 }),
  ).toBeVisible();
  await expect(
    tree.getByRole("link", { name: new RegExp(renamed) }),
  ).toBeHidden();
});
