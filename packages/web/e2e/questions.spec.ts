import test from "@playwright/test";

import {
  chatMessages,
  type FakeEndpoint,
  lastUserMessage,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { send, signIn, useEndpointAsMediumTier } from "./helpers/chat";

const expect = test.expect;

test.describe("Questions to people", () => {
  let endpoint: FakeEndpoint;
  const received: string[] = [];

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const message = lastUserMessage(body);
        received.push(message);
        if (chatMessages(body).at(-1)?.role === "tool") return "Waiting.";
        if (message.includes("answer to question")) return "Thanks, merging.";
        return {
          toolCalls: [
            {
              name: "ask_people",
              arguments: {
                question: "Squash or rebase?",
                options: ["Squash", "Rebase"],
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

  test("asks a question, takes a click as the answer and delivers it to the agent", async ({
    page,
  }) => {
    const name = `Asker ${Date.now().toString()}`;
    await signIn(page, "questions", "agents");
    await page.getByRole("button", { name: "Create agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();

    await send(page, "ready to merge");
    const card = page.getByRole("article", { name: `Question from ${name}` });
    await expect(card).toContainText("Squash or rebase?");
    await expect(
      page.getByText("Your message answers: Squash or rebase?"),
    ).toBeVisible();

    await card.getByRole("button", { name: "Rebase" }).click();

    await expect(card).toContainText("Answered by");
    await expect(card.getByRole("button", { name: "Squash" })).toBeHidden();
    await expect(page.getByText("Answer to: Squash or rebase?")).toBeVisible();
    await expect(page.getByText("Thanks, merging.")).toBeVisible();
    expect(received.at(-1)).toMatch(/answer to question q\d+\]/);
    await expect(
      page.getByText("Your message answers: Squash or rebase?"),
    ).toBeHidden();
  });
});
