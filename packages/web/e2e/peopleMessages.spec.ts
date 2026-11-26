import test from "@playwright/test";

import {
  chatMessages,
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { send, signIn, useEndpointAsMediumTier } from "./helpers/chat";

const expect = test.expect;

test.describe("Messages to people", () => {
  let endpoint: FakeEndpoint;

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const asked = lastUserText(body);
        if (chatMessages(body).at(-1)?.role === "tool") return "Posted it.";
        return {
          toolCalls: [
            {
              name: "message_people",
              arguments: { text: `Result for ${asked}` },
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

  test("shows a message to people on the desk and as unread in the agent list", async ({
    page,
    browser,
  }) => {
    const name = `Poster ${Date.now().toString()}`;
    await signIn(page, "people-a", "agents");
    await page.getByRole("button", { name: "Create agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();

    await send(page, "the build");
    const message = page.getByRole("article", {
      name: `Message to people from ${name}`,
    });
    await expect(message).toContainText("Result for the build");

    const other = await browser.newPage();
    await signIn(other, "people-b", "agents");
    const row = other.getByRole("listitem").filter({ hasText: name });
    await expect(row.getByText("New message")).toBeVisible();
    await expect(row.getByText("Result for the build")).toBeVisible();

    await page.goto("/agents");
    const ownRow = page.getByRole("listitem").filter({ hasText: name });
    await expect(ownRow).toBeVisible();
    await expect(ownRow.getByText("New message")).toBeHidden();
    await other.close();
  });
});
