import test from "@playwright/test";

import { signIn } from "./helpers/chat";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

test("registers an OAuth app and returns from a cancelled sign-in without linking", async ({
  page,
}) => {
  const app = `Fake Provider ${uniqueSuffix()}`;
  await signIn(page, "oauth", "settings/integrations/oauth-apps");
  await expect(
    page.getByRole("heading", { name: "Integrations", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "New OAuth app" }).click();
  await page.getByRole("menuitem", { name: "Custom OAuth provider" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("textbox", { name: "Redirect URI" }),
  ).toHaveValue(/\/oauth\/callback$/);
  await expect(
    dialog.getByRole("button", { name: "Copy Redirect URI" }),
  ).toBeVisible();
  await dialog.getByLabel("Name", { exact: true }).fill(app);
  await dialog.getByLabel("Client ID").fill("synthetic-client");
  await dialog.getByLabel("Client secret").fill("synthetic-client-secret");
  await dialog.getByLabel("Scopes").fill("files.read");
  await dialog.getByRole("button", { name: "Advanced settings" }).click();
  await dialog
    .getByLabel("Authorization endpoint")
    .fill("https://auth.example.test/authorize");
  await dialog
    .getByLabel("Token endpoint")
    .fill("https://auth.example.test/token");
  await dialog.getByLabel("Account identity").click();
  await page
    .getByRole("option", { name: "Do not verify the account", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Save app" }).click();
  await expect(dialog).toBeHidden();
  const table = page.getByRole("table", { name: "OAuth apps" });
  await expect(
    table.getByRole("button", { name: `${app} auth.example.test` }),
  ).toBeVisible();

  let authorize: URL | undefined;
  await page.route("https://auth.example.test/**", async (route) => {
    authorize = new URL(route.request().url());
    const back = new URL("/oauth/callback", page.url());
    back.searchParams.set("state", authorize.searchParams.get("state") ?? "");
    back.searchParams.set("error", "access_denied");
    await route.fulfill({ status: 302, headers: { location: back.href } });
  });
  await page.goto("/settings/integrations");
  await page.getByRole("button", { name: "New connection" }).click();
  await dialog.getByLabel("Service", { exact: true }).click();
  await page
    .getByRole("option", { name: "Custom OAuth account", exact: true })
    .click();
  await dialog.getByLabel("OAuth app").click();
  await page.getByRole("option", { name: app, exact: true }).click();
  await expect(dialog.getByLabel("Connection name")).toHaveValue("");
  await dialog.getByRole("button", { name: "Continue to sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "The account was not linked" }),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText(
    "The sign-in was cancelled at the provider.",
  );
  await expect(page).toHaveURL(/\/oauth\/callback$/);
  expect(authorize?.searchParams.get("client_id")).toBe("synthetic-client");
  expect(authorize?.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authorize?.searchParams.get("scope")).toBe("files.read");

  await page.goBack();
  await page.goto("/oauth/callback?state=replayed&error=access_denied");
  await expect(page.getByRole("alert")).toHaveText(
    "This sign-in link expired or belongs to another session. Start again.",
  );
  await page.getByRole("link", { name: "Back to integrations" }).click();
  await expect(
    page.getByRole("table", { name: "Connections" }).getByText(app),
  ).toHaveCount(0);

  await page.goto("/settings/integrations/oauth-apps");
  await page.getByRole("button", { name: `Actions for ${app}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "No account connections use it.",
  );
  await page.getByRole("button", { name: "Delete app" }).click();
  await expect(page.getByRole("alertdialog")).toBeHidden();
  await expect(table.getByText(app)).toHaveCount(0);
});

test("sets up a Google app with permissions from the Google scope catalog", async ({
  page,
}) => {
  await signIn(page, "google", "settings/integrations/oauth-apps");
  await page.getByRole("button", { name: "New OAuth app" }).click();
  await page.getByRole("menuitem", { name: "Google" }).click();
  const dialog = page.getByRole("dialog", { name: "New Google app" });
  await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue(
    "Google",
  );
  await expect(dialog.getByLabel("Issuer URL")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Advanced settings" }),
  ).toHaveCount(0);
  for (const scope of ["gmail.readonly", "gmail.send", "gmail.modify"])
    await expect(dialog.getByText(scope, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove gmail.send" }).click();
  await expect(dialog.getByText("gmail.send", { exact: true })).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Permissions" }).click();
  await page
    .getByRole("combobox", { name: "Search by product, action or URL" })
    .fill("calendar.readonly");
  await page
    .getByRole("option", {
      name: /See and download any calendar you can access/,
    })
    .click();
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByText("calendar.readonly", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});
