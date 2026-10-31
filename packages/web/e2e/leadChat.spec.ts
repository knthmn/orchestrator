import test, { type Browser, type Page } from "@playwright/test";

import {
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { getOtpFromEmail } from "./helpers/mailpit";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

const HOLD = "[hold]";

async function signIn(page: Page, slug: string, redirectUrl: string) {
  const email = `chat-${slug}-${Date.now().toString()}@example.com`;
  await page.goto(`/signin?redirectUrl=${redirectUrl}`);
  await waitForHydration(page);
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  await page.getByRole("textbox", { name: /email/i }).press("Enter");
  await expect(
    page.getByRole("button", { name: /verify and sign in/i }),
  ).toBeVisible();
  const otp = await getOtpFromEmail(email);
  await page.locator("input[data-slot='input-otp']").fill(otp);
  await page.getByRole("button", { name: /verify and sign in/i }).click();
}

async function useEndpointAsMediumTier(browser: Browser, baseUrl: string) {
  const page = await browser.newPage();
  const name = `Lead chat ${Date.now().toString()}`;
  await signIn(page, "setup", "settings/models");
  await page.getByRole("button", { name: "Add connection" }).click();
  await page
    .getByRole("menuitem", { name: "OpenAI-compatible endpoint" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Base URL").fill(baseUrl);
  await dialog.getByRole("button", { name: "Load models" }).click();
  await dialog.getByRole("button", { name: "echo" }).click();
  await dialog.getByRole("button", { name: "Save endpoint" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Change the Medium tier" }).click();
  await dialog.getByLabel("Connection").selectOption({ label: name });
  await dialog.getByLabel("Model").selectOption("echo");
  await dialog.getByRole("button", { name: "Save tier" }).click();
  await expect(dialog).toBeHidden();
  await page.close();
}

async function send(page: Page, text: string) {
  await page.getByLabel("Your message").fill(text);
  await page.getByLabel("Your message").press("Enter");
}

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
    await signIn(page, "answer", "agents/lead");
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
    await signIn(page, "queue", "agents/lead");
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
    await signIn(page, "stop", "agents/lead");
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
    await signIn(page, "a11y", "agents/lead");
    await expect(
      page.getByRole("list", { name: "Conversation" }).getByRole("listitem"),
    ).not.toHaveCount(0);

    const violations = await scanForA11yViolations(page);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});
