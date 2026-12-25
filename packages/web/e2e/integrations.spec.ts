import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

test("opens a named connection on its own page, grants it with a level and keeps entered credentials write-only", async ({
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
  await page.getByRole("button", { name: "New connection" }).click();
  await chooseOption(
    page,
    dialog.getByLabel("Service", { exact: true }),
    "GitHub",
  );
  await dialog.getByLabel("Connection name").fill(name);
  await expect(dialog.getByLabel("Owner scope")).toHaveCount(0);
  await chooseOption(
    page,
    dialog.getByLabel("Authentication"),
    "Personal access token",
  );
  const field = dialog.getByLabel("Personal access token", { exact: true });
  await expect(field).toHaveAttribute("type", "password");
  await field.fill("synthetic-test-value");
  await dialog.getByRole("button", { name: "Create connection" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("searchbox", { name: "Search connections" }).fill(name);
  const table = page.getByRole("table", { name: "Connections" });
  const row = table.getByRole("row").filter({ hasText: name });
  await expect(row).toContainText("Nobody");
  await row.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\/[\da-f-]{36}$/);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  await page.goto("/settings/oauth-apps");
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await page.goto("/settings/integrations");
  const tabs = page.getByRole("navigation", { name: "Integration sections" });
  const currentTab = tabs.locator("[aria-current=page]");
  await page.getByRole("searchbox", { name: "Search connections" }).fill(name);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(currentTab).toHaveText(/^Connections/);
  await tabs.getByRole("link", { name: /^OAuth apps/ }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\/oauth-apps$/);
  await expect(page).toHaveTitle(/^OAuth apps/);
  await expect(currentTab).toHaveText(/^OAuth apps/);
  await expect(
    page
      .getByRole("navigation", { name: "Breadcrumb" })
      .locator("[aria-current=page]"),
  ).toHaveText("OAuth apps");
  await expect(
    page.getByRole("button", { name: "New OAuth app" }),
  ).toBeVisible();
  await page.goBack();
  await table.getByRole("link", { name: new RegExp(name) }).click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  await page.getByRole("tab", { name: "Access" }).click();
  await expect(page).toHaveURL(/[?&]tab=access$/);
  const access = page.getByRole("region", { name: /^Access/ });
  await expect(access).toContainText("Nobody can use this connection yet.");
  await access.getByRole("button", { name: "Add access" }).click();
  const grant = page.getByRole("dialog", { name: `Add access to ${name}` });
  await grant.getByRole("combobox", { name: "Scopes and agents" }).click();
  await page.getByRole("option", { name: new RegExp(`^${scope}`) }).click();
  await page.keyboard.press("Escape");
  await grant.getByLabel("Access").click();
  await page
    .getByRole("option", { name: /^Native tools and commands/ })
    .click();
  await expect(grant).toContainText("gh and Git share access");
  await expect(grant).toContainText(
    "personal access token keeps its full permissions",
  );
  await grant.getByRole("button", { name: "Add access" }).click();
  await expect(grant).toBeHidden();
  await expect(
    access.getByRole("link", { name: scope, exact: true }),
  ).toBeVisible();
  await expect(access).toContainText("Native tools and commands");
  await expect(page.getByText(`Granted to the scope ${scope}`)).toBeVisible();

  await access
    .getByRole("button", { name: `Access actions for ${scope} on ${name}` })
    .click();
  await page.getByRole("menuitem", { name: "Change level" }).click();
  const level = page.getByRole("dialog", { name: `Change level for ${scope}` });
  await level.getByLabel("Access").click();
  await page.getByRole("option", { name: /^Native tools,/ }).click();
  await level.getByRole("button", { name: "Save" }).click();
  await expect(level).toBeHidden();
  await expect(access).not.toContainText("Native tools and commands");
  await expect(
    page.getByText(`Changed the scope ${scope} to native tools`),
  ).toBeVisible();

  await access
    .getByRole("button", { name: `Access actions for ${scope} on ${name}` })
    .click();
  await page.getByRole("menuitem", { name: "Revoke access" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Revoke access" })
    .click();
  await expect(access).toContainText("Nobody can use this connection yet.");
  await expect(
    page.getByText(`Revoked native tools from the scope ${scope}`),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Configuration" }).click();
  const address = await page
    .getByText(/\/api\/webhooks\//)
    .first()
    .innerText();
  const refused = await page.request.post(new URL(address.trim()).pathname, {
    data: {},
  });
  expect(refused.status()).toBe(401);
  await page.getByRole("tab", { name: "Events" }).click();
  await expect(page).toHaveURL(/[?&]tab=events$/);
  const events = page.getByRole("table", { name: "Events" });
  await expect(events).toContainText("Rejected");
  await events.getByRole("button", { name: "Open event: Rejected" }).click();
  await expect(page.getByRole("dialog")).toContainText("Response to GitHub");
  await page.keyboard.press("Escape");
  await chooseOption(page, page.getByLabel("Outcome"), "Delivered");
  await page.keyboard.press("Escape");
  await expect(page.getByText("No matching events.")).toBeVisible();

  await page
    .getByRole("button", { name: "Edit connection", exact: true })
    .click();
  await expect(field).toHaveValue("");
  await expect(page.getByText("synthetic-test-value")).toHaveCount(0);
});

test("creates, opens and deletes a custom webhook from the Webhooks tab", async ({
  page,
}) => {
  const name = `deploys-${uniqueSuffix()}`;
  const agent = `Webhook agent ${uniqueSuffix()}`;
  await signIn(page, "webhooks", "agents");
  await page.getByRole("button", { name: "Create agent" }).click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Name", { exact: true }).fill(agent);
  await chooseOption(
    page,
    create.getByRole("combobox", { name: "Scope", exact: true }),
    "General",
  );
  await create.getByLabel("Role").fill("Checks webhooks");
  await create.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("heading", { name: agent })).toBeVisible();

  const list = /\/settings\/integrations\/webhooks$/;
  await page.goto("/settings/integrations");
  await page
    .getByRole("navigation", { name: "Integration sections" })
    .getByRole("link", { name: /^Webhooks/ })
    .click();
  await expect(page).toHaveURL(list);

  await page.getByRole("link", { name: "New webhook" }).click();
  await expect(page).toHaveURL(/\/settings\/integrations\/webhooks\/new$/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(list);

  await page.getByRole("link", { name: "New webhook" }).click();
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("combobox", { name: "Agents to wake" }).click();
  await page.getByRole("option", { name: new RegExp(agent) }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Create webhook" }).click();
  await expect(page).toHaveURL(
    /\/settings\/integrations\/webhooks\/[\da-f-]{36}$/,
  );
  const address = page.url();

  await page
    .getByRole("navigation", { name: "Breadcrumb" })
    .getByRole("link", { name: "Webhooks" })
    .click();
  await expect(page).toHaveURL(list);
  await page
    .getByRole("table", { name: "Webhooks" })
    .getByRole("link", { name })
    .click();
  await expect(page).toHaveURL(address);
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page).toHaveURL(/\/edit$/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveURL(address);

  await page
    .getByRole("button", { name: /actions/i })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Delete webhook" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Delete webhook" })
    .click();
  await expect(page).toHaveURL(list);
  await expect(page.getByRole("link", { name })).toHaveCount(0);
});
