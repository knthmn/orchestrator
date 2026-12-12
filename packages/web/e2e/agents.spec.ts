import test from "@playwright/test";

import {
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { send, signIn, useEndpointAsPool } from "./helpers/chat";

const expect = test.expect;

test.describe("Agents", () => {
  let endpoint: FakeEndpoint;

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => `Echo: ${lastUserText(body)}`,
    });
    await useEndpointAsPool(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    await endpoint.close();
  });

  test("creates an agent, chats with it, archives and revives it", async ({
    page,
  }) => {
    const name = `Tester ${Date.now().toString()}`;
    const text = `hello ${name}`;
    await signIn(page, "agents", "agents");

    await page.getByRole("button", { name: "Create agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByLabel("Role").fill("Tests things");
    const pool = dialog.getByLabel("Model pool");
    await expect(pool).toBeEnabled();
    const poolName = (await pool.innerText()).trim();
    expect(poolName).not.toBe("");
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();

    await send(page, text);
    const conversation = page.getByRole("list", { name: "Conversation" });
    await expect(conversation.getByText(`Echo: ${text}`)).toBeVisible();

    await page.getByRole("link", { name: "Messages" }).click();
    const log = page.getByRole("list", { name: "Message log" });
    await expect(log.getByText(`Echo: ${text}`)).toBeVisible();
    await expect(log.getByText(text, { exact: true })).toBeVisible();

    await page.goBack();
    await page.getByRole("button", { name: "Agent actions" }).click();
    await page.getByRole("menuitem", { name: "Archive agent" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Archive agent" })
      .click();
    await expect(
      page.getByText("This agent is archived. Revive it to send it messages."),
    ).toBeVisible();

    await page.getByRole("button", { name: "Revive agent" }).click();
    await expect(page.getByLabel("Your message")).toBeVisible();
    await expect(conversation.getByText(`Echo: ${text}`)).toBeVisible();

    await page.goto("/agents");
    await page.getByLabel("Filter by name or role").fill(name);
    const row = page
      .getByRole("table", { name: "Agents" })
      .getByRole("row")
      .filter({ hasText: name });
    await expect(row).toContainText("Idle");
    await expect(row).toContainText("minute");
    await row.getByRole("cell", { name: poolName, exact: true }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  });
});
