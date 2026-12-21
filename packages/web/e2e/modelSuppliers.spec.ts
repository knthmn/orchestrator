import test, { type Page } from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { modelRow, openNewPool } from "./helpers/modelPools";
import { chooseOption } from "./helpers/select";
import { signIn, uniqueEmail } from "./helpers/signIn";

const expect = test.expect;

async function openModels(page: Page, email: string) {
  await signIn(page, email);
  await page.goto("/settings/models");
  await expect(
    page.getByRole("heading", { name: "Model providers" }),
  ).toBeVisible();
}

async function addSupplier(page: Page, name: string) {
  await page.getByRole("button", { name: "Add connection" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
  await expect(page.locator("[data-slot='dropdown-menu-content']")).toHaveCount(
    0,
  );
  return page.getByRole("dialog");
}

async function selectSupplierMenuItem(
  page: Page,
  name: string,
  touch: boolean,
) {
  const item = page.getByRole("menuitem", { name, exact: true });
  await expect(item).toBeVisible();
  if (touch) await item.tap();
  else await item.click();
}

async function mockSignIn(page: Page, events: unknown[]) {
  await page.route("**/api/rpc/modelConnections/signIn", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/event-stream",
      body: events
        .map(
          (event) =>
            `event: message\ndata: ${JSON.stringify({ json: event })}\n\n`,
        )
        .join(""),
    }),
  );
}

test.describe("Named model suppliers", () => {
  test("groups coding-plan regions and catalogs", async ({
    page,
  }, testInfo) => {
    await openModels(page, uniqueEmail("supplier-variants", testInfo));
    for (const variant of [
      {
        supplier: "MiniMax",
        option: "China",
        title: "MiniMax coding plan (China)",
      },
      {
        supplier: "Qwen Token Plan",
        option: "Team and business",
        title: "Qwen Token Plan (team and business)",
      },
      {
        supplier: "Xiaomi MiMo Token Plan",
        option: "Europe (Amsterdam)",
        title: "Xiaomi MiMo Token Plan (Europe, Amsterdam)",
      },
    ]) {
      await page.getByRole("button", { name: "Add connection" }).click();
      await selectSupplierMenuItem(
        page,
        variant.supplier,
        testInfo.project.use.hasTouch === true,
      );
      await selectSupplierMenuItem(
        page,
        variant.option,
        testInfo.project.use.hasTouch === true,
      );
      const dialog = page.getByRole("dialog");
      await expect(dialog).toHaveAccessibleName(`Connect ${variant.title}`);
      await expect(dialog.getByLabel("API key", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
  });

  test("keeps a tapped supplier open when the pointer crosses another supplier @mobile", async ({
    page,
  }, testInfo) => {
    await openModels(page, uniqueEmail("supplier-touch-lifecycle", testInfo));
    await page.clock.install();
    await page.getByRole("button", { name: "Add connection" }).tap();
    const qwen = page.getByRole("menuitem", {
      name: "Qwen Token Plan",
      exact: true,
    });
    await qwen.tap();
    const menu = page.getByRole("menu", {
      name: "Qwen Token Plan",
      exact: true,
    });
    await expect(menu).toBeVisible();
    const sibling = page.getByRole("menuitem", {
      name: "Xiaomi MiMo Token Plan",
      exact: true,
    });
    await sibling.hover();
    await page.clock.runFor(500);
    await expect(menu).toBeVisible();
    await expect(qwen).toHaveAttribute("aria-expanded", "true");
    await expect(sibling).toHaveAttribute("aria-expanded", "false");
    await sibling.tap();
    await expect(sibling).toHaveAttribute("aria-expanded", "true");
    await expect(qwen).toHaveAttribute("aria-expanded", "false");
    await qwen.tap();
    await expect(qwen).toHaveAttribute("aria-expanded", "true");
    await expect(sibling).toHaveAttribute("aria-expanded", "false");
    await menu
      .getByRole("menuitem", { name: "Team and business", exact: true })
      .tap();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleName(
      "Connect Qwen Token Plan (team and business)",
    );
    await expect(dialog.getByLabel("API key", { exact: true })).toBeVisible();
  });

  test("persists native API keys and exposes their catalogs @desktop", async ({
    page,
  }, testInfo) => {
    const email = uniqueEmail("supplier-keys", testInfo);
    await openModels(page, email);
    const name = `Gemini ${Date.now().toString()}`;
    const dialog = await addSupplier(page, "Google Gemini API key");
    await dialog.getByLabel("Name", { exact: true }).fill(name);
    await dialog.getByLabel("API key", { exact: true }).fill("e2e-gemini-key");
    await expect(dialog).toContainText(/bills.*separately/);
    await dialog.getByRole("button", { name: "Save connection" }).click();
    await expect(dialog).toBeHidden();

    const row = await modelRow(page, "Connections", name);
    await expect(row).toContainText(/pi catalog/i);
    await expect(row).not.toContainText("API key stored");
    await page.reload();
    await modelRow(page, "Connections", name);
    await expect(row).toContainText(/pi catalog/i);
    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    await expect(dialog.getByText(/A key is stored/)).toBeVisible();
    await expect(dialog.getByLabel("API key", { exact: true })).toHaveValue("");
    await expect(dialog.getByText(/Claude Code is not installed/)).toHaveCount(
      0,
    );
    await expect(dialog.getByLabel("Base URL")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Save connection" }).click();
    await expect(dialog).toBeHidden();
    await modelRow(page, "Connections", name);
    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
    await expect(dialog.getByText(/A key is stored/)).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();

    const poolName = `Pool ${name}`;
    await openNewPool(page);
    await dialog.getByLabel("Name").fill(poolName);
    await dialog.getByRole("button", { name: "Add model" }).click();
    await chooseOption(page, dialog.getByLabel("Connection of model 1"), name);
    await dialog.getByLabel("Model 1", { exact: true }).click();
    const option = page.getByRole("option").first();
    await expect(option).not.toHaveText("");
    await option.click();
    await dialog.getByRole("button", { name: "Save pool" }).click();
    await expect(dialog).toBeHidden();
    const poolRow = await modelRow(page, "Model pools", poolName);
    await expect(poolRow.getByText(name, { exact: true })).toBeVisible();

    await modelRow(page, "Connections", name);

    await row.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Remove", exact: true }).click();
    await page
      .getByRole("button", { name: "Remove connection", exact: true })
      .click();
    await expect(page.getByRole("alertdialog")).toBeHidden();
    await expect(row).toHaveCount(0);
    await modelRow(page, "Model pools", poolName);
    await expect(poolRow).toContainText("No available model");
    await expect(poolRow.getByText(name, { exact: true })).toHaveCount(0);
  });

  test("shows native Anthropic API billing without a CLI requirement", async ({
    page,
  }, testInfo) => {
    await openModels(page, uniqueEmail("anthropic-api", testInfo));
    const dialog = await addSupplier(page, "Anthropic API key");
    await expect(dialog).toContainText(/bills.*separately/);
    await expect(dialog.getByText(/Claude Code is not installed/)).toHaveCount(
      0,
    );
    await expect(dialog.getByLabel("API key", { exact: true })).toHaveAttribute(
      "type",
      "password",
    );
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
  });

  test("shows device authorization without treating it as a pasted code", async ({
    page,
  }, testInfo) => {
    await openModels(page, uniqueEmail("copilot-device", testInfo));
    await mockSignIn(page, [
      { type: "started", flowId: "e2e-device", kind: "github-copilot" },
      {
        type: "deviceCode",
        userCode: "ABCD-EFGH",
        verificationUri: "https://github.com/login/device",
        expiresInSeconds: 900,
      },
    ]);
    const dialog = await addSupplier(page, "GitHub Copilot");
    await dialog
      .getByLabel("Name", { exact: true })
      .fill("Device authorization");
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(dialog.getByText("ABCD-EFGH", { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("link", {
        name: /Open|Authorize|Sign in|verification/i,
      }),
    ).toHaveAttribute("href", "https://github.com/login/device");
    await expect(
      dialog.getByRole("button", { name: "Submit code", exact: true }),
    ).toHaveCount(0);
    expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
  });

  test("accepts a blank Copilot Enterprise domain", async ({
    page,
  }, testInfo) => {
    await openModels(page, uniqueEmail("copilot-domain", testInfo));
    await mockSignIn(page, [
      { type: "started", flowId: "e2e-domain", kind: "github-copilot" },
      {
        type: "prompt",
        promptId: "e2e-enterprise",
        promptType: "text",
        message: "GitHub Enterprise URL/domain (blank for github.com)",
        placeholder: "company.ghe.com",
        options: null,
        allowEmpty: true,
      },
    ]);
    let answer: unknown;
    await page.route(
      "**/api/rpc/modelConnections/answerSignIn",
      async (route) => {
        answer = route.request().postDataJSON();
        await route.fulfill({ status: 200, json: { json: null } });
      },
    );
    const dialog = await addSupplier(page, "GitHub Copilot");
    await dialog.getByLabel("Name", { exact: true }).fill("GitHub account");
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(dialog.getByPlaceholder("company.ghe.com")).toBeVisible();
    await dialog.getByRole("button", { name: /Submit|Continue|Send/ }).click();
    await expect
      .poll(() => answer)
      .toMatchObject({
        json: { flowId: "e2e-domain", promptId: "e2e-enterprise", value: "" },
      });
  });

  test("asks for the complete ChatGPT redirect URL", async ({
    page,
  }, testInfo) => {
    await openModels(page, uniqueEmail("chatgpt-redirect", testInfo));
    await mockSignIn(page, [
      { type: "started", flowId: "e2e-chatgpt", kind: "openai" },
      {
        type: "authUrl",
        url: "https://auth.openai.com/authorize",
        instructions: null,
      },
      {
        type: "prompt",
        promptId: "e2e-redirect",
        promptType: "manualCode",
        message: "Paste the full callback URL from the browser",
        placeholder: "http://127.0.0.1:1455/auth/callback",
        options: null,
        allowEmpty: false,
      },
    ]);
    let answer: unknown;
    await page.route(
      "**/api/rpc/modelConnections/answerSignIn",
      async (route) => {
        answer = route.request().postDataJSON();
        await route.fulfill({ status: 200, json: { json: null } });
      },
    );
    const dialog = await addSupplier(page, "ChatGPT subscription");
    await dialog.getByLabel("Name", { exact: true }).fill("ChatGPT redirect");
    await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
    const redirect =
      "http://127.0.0.1:1455/auth/callback?code=e2e-code&state=e2e-state&client_id=e2e-client";
    await dialog
      .getByPlaceholder("http://127.0.0.1:1455/auth/callback")
      .fill(redirect);
    await dialog.getByRole("button", { name: /Submit|Continue|Send/ }).click();
    await expect.poll(() => JSON.stringify(answer)).toContain(redirect);
    expect(JSON.stringify(answer)).toContain("e2e-redirect");
  });
});
