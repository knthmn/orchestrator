import test from "@playwright/test";

import { ATTENTION_REFRESH_MS } from "../src/definitions/attention.defn";
import {
  chatMessages,
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { send, signIn, useEndpointAsDefaultPool } from "./helpers/chat";

const expect = test.expect;

test.describe("Inbox", () => {
  let endpoint: FakeEndpoint;

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const text = lastUserText(body);
        if (chatMessages(body).at(-1)?.role === "tool") return "Waiting.";
        if (text.startsWith("key entered")) {
          return { toolCalls: [{ name: "clear_attention", arguments: {} }] };
        }
        if (text.startsWith("please block")) {
          return {
            toolCalls: [
              {
                name: "require_attention",
                arguments: { reason: `Enter the key for ${text.slice(-13)}` },
              },
            ],
          };
        }
        return "Noted.";
      },
    });
    await useEndpointAsDefaultPool(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    await endpoint.close();
  });

  test("shows a blocked agent in another browser, keeps it through a reply and drops it once the agent clears it", async ({
    page,
    browser,
  }) => {
    const stamp = Date.now().toString();
    const name = `Blocked ${stamp}`;
    await signIn(page, "inbox-a", "agents");
    await page.getByRole("button", { name: "Create agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await send(page, `please block ${stamp}`);
    const banner = page.getByRole("status", { name: "Attention status" });
    await expect(banner).toContainText(`Enter the key for ${stamp}`);

    const other = await browser.newPage();
    await other.clock.install();
    await signIn(other, "inbox-b", "inbox");
    const row = other.getByRole("listitem", {
      name: `${name} needs attention`,
    });
    await expect(row).toContainText(`Enter the key for ${stamp}`);
    await expect(
      other.getByRole("link", {
        name: /^Inbox, \d+ needs? attention$/,
      }),
    ).toBeVisible();

    await row.getByLabel(`Reply on the desk of ${name}`).fill("on it");
    await row.getByRole("button", { name: "Send" }).click();
    await expect(row).toContainText("Sent to the desk of");
    await expect(row).toContainText(/replied/);
    await expect(page.getByText("on it")).toBeVisible();
    await expect(banner).toBeVisible();

    await send(page, `key entered ${stamp}`);
    await expect(banner).toBeHidden();
    const refreshed = other.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/rpc/desks/attention" &&
        response.ok(),
    );
    await other.clock.fastForward(ATTENTION_REFRESH_MS);
    await refreshed;
    await expect(row).toBeHidden();
    await other.close();
  });
});
