import test from "@playwright/test";

import {
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { send, signIn, useEndpointAsMediumTier } from "./helpers/chat";

const expect = test.expect;

const HOLD = "[hold]";

// Every signed-in user shares the lead's one desk, so the tests take turns and
// run in one project only (see playwright.config.ts).
test.describe("Chat with the lead", () => {
  test.describe.configure({ mode: "serial" });
  let endpoint: FakeEndpoint;
  const holds: (() => void)[] = [];

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const text = lastUserText(body);
        return (async function* () {
          if (text.startsWith(HOLD)) {
            yield `Partial for ${text}`;
            await new Promise<void>((resolve) => {
              holds.push(resolve);
            });
            yield " and the rest";
            return;
          }
          yield "Echo: ";
          yield text;
        })();
      },
    });
    await useEndpointAsMediumTier(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    for (const release of holds) release();
    await endpoint.close();
  });

  test("streams an answer and shows it again after a reload", async ({
    page,
  }) => {
    const text = `hello ${Date.now().toString()}`;
    await signIn(page, "answer", "agents/default");
    await expect(page.getByRole("heading", { name: "Lead" })).toBeVisible();

    await send(page, text);

    const conversation = page.getByRole("list", { name: "Conversation" });
    await expect(conversation.getByText(`Echo: ${text}`)).toBeVisible();
    await page.reload();
    await expect(conversation.getByText(`Echo: ${text}`)).toBeVisible();
    await expect(conversation.getByText(text, { exact: true })).toBeVisible();
  });

  test("answers a message sent during an answer next", async ({ page }) => {
    const first = `${HOLD} first ${Date.now().toString()}`;
    const second = `second ${Date.now().toString()}`;
    await signIn(page, "queue", "agents/default");
    const conversation = page.getByRole("list", { name: "Conversation" });

    await send(page, first);
    await expect(conversation.getByText(`Partial for ${first}`)).toBeVisible();
    await send(page, second);
    await expect(
      conversation
        .getByRole("listitem")
        .filter({ hasText: second })
        .getByText("Waiting for the current answer to finish"),
    ).toBeVisible();
    holds.shift()?.();

    await expect(
      conversation.getByText(`Partial for ${first} and the rest`),
    ).toBeVisible();
    await expect(conversation.getByText(`Echo: ${second}`)).toBeVisible();
    await expect(
      page.getByText("Waiting for the current answer to finish"),
    ).toBeHidden();
  });

  test("stops an answer and puts a waiting message back", async ({ page }) => {
    const text = `${HOLD} stop ${Date.now().toString()}`;
    const waiting = `waiting ${Date.now().toString()}`;
    await signIn(page, "stop", "agents/default");
    const conversation = page.getByRole("list", { name: "Conversation" });

    await send(page, text);
    await expect(conversation.getByText(`Partial for ${text}`)).toBeVisible();
    await send(page, waiting);
    await expect(
      conversation
        .getByRole("listitem")
        .filter({ hasText: waiting })
        .getByText("Waiting for the current answer to finish"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Stop answer" }).click();

    await expect(page.getByLabel("Your message")).toHaveValue(waiting);

    const answer = conversation
      .getByRole("article")
      .filter({ hasText: `Partial for ${text}` });
    await expect(answer.getByText("Stopped")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Stop answer" }),
    ).toBeHidden();
  });

  test("chat page has no WCAG AA violations", async ({ page }) => {
    await signIn(page, "a11y", "agents/default");
    await expect(
      page.getByRole("list", { name: "Conversation" }).getByRole("listitem"),
    ).not.toHaveCount(0);

    const violations = await scanForA11yViolations(page);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});
