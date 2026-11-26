import test from "@playwright/test";

import {
  chatMessages,
  type FakeEndpoint,
  lastUserMessage,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { send, signIn, useEndpointAsMediumTier } from "./helpers/chat";

const expect = test.expect;

test.describe("Inbox", () => {
  let endpoint: FakeEndpoint;

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const message = lastUserMessage(body);
        const text = lastUserText(body);
        if (chatMessages(body).at(-1)?.role === "tool") {
          return Array.from(
            { length: 60 },
            (_, index) => `Waiting, step ${String(index)}.`,
          ).join("\n\n");
        }
        if (message.includes("answer to question")) return "Thanks.";
        return {
          toolCalls: [
            {
              name: "ask_people",
              arguments: {
                question: `Inbox question for ${text.slice(-13)}`,
                options: ["Yes", "No"],
              },
            },
          ],
        };
      },
    });
    await useEndpointAsMediumTier(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    await endpoint.close();
  });

  test("counts an open question in another browser, opens the desk at it and answers it in the inbox", async ({
    page,
    browser,
  }) => {
    const stamp = Date.now().toString();
    const name = `Inboxer ${stamp}`;
    await signIn(page, "inbox-a", "agents");
    await page.getByRole("button", { name: "Create agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await send(page, `please ask ${stamp}`);
    const card = page.getByRole("article", { name: `Question from ${name}` });
    await expect(card).toContainText(`Inbox question for ${stamp}`);

    const other = await browser.newPage();
    await signIn(other, "inbox-b", "inbox");
    const row = other
      .getByRole("listitem")
      .filter({ hasText: `Inbox question for ${stamp}` });
    await expect(row).toBeVisible();
    await expect(
      other.getByRole("link", { name: /^Inbox, \d+ open questions?$/ }),
    ).toBeVisible();

    await row.getByRole("link", { name: `Open the desk of ${name}` }).click();
    const opened = other
      .getByRole("article", { name: `Question from ${name}` })
      .filter({ hasText: `Inbox question for ${stamp}` });
    await expect(opened).toBeInViewport();
    await other.goBack();

    await row.getByRole("button", { name: "Yes" }).click();

    await expect(row).toContainText("Answered by");
    await row.getByRole("button", { name: "Remove from the inbox" }).click();
    await expect(row).toBeHidden();
    await expect(card).toContainText("Answered by");
    await expect(page.getByText("Thanks.")).toBeVisible();
    await other.close();
  });
});
