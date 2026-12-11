import test from "@playwright/test";

import {
  type FakeEndpoint,
  lastUserMessage,
  lastUserText,
  startFakeEndpoint,
} from "../src/server/testFakeEndpoint";
import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import {
  openAgent,
  send,
  signIn,
  useEndpointAsDefaultPool,
} from "./helpers/chat";

const expect = test.expect;

const HOLD = "[hold]";
const FILES = "[files]";
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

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
          yield text.startsWith(FILES) ? lastUserMessage(body) : text;
        })();
      },
    });
    await useEndpointAsDefaultPool(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    for (const release of holds) release();
    await endpoint.close();
  });

  test("streams an answer and shows it again after a reload", async ({
    page,
  }) => {
    const text = `hello ${Date.now().toString()}`;
    await signIn(page, "answer", "agents");
    await openAgent(page, "Lead");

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
    await signIn(page, "queue", "agents");
    await openAgent(page, "Lead");
    await page.getByRole("radio", { name: "All" }).click();
    const conversation = page.getByRole("list", { name: "Conversation" });

    await send(page, first);
    await expect(conversation.getByText(`Partial for ${first}`)).toBeVisible();
    await page.getByLabel("Your message").fill(second);
    await page
      .getByRole("button", { name: "Queue for after this answer" })
      .click();
    await expect(
      conversation
        .getByRole("listitem")
        .filter({ hasText: second })
        .getByText("Queued as a follow-up"),
    ).toBeVisible();
    holds.shift()?.();

    await expect(
      conversation.getByText(`Partial for ${first} and the rest`),
    ).toBeVisible();
    await expect(conversation.getByText(`Echo: ${second}`)).toBeVisible();
    await expect(page.getByText("Queued as a follow-up")).toBeHidden();
  });

  test("stops an answer and puts a waiting message back", async ({ page }) => {
    const text = `${HOLD} stop ${Date.now().toString()}`;
    const waiting = `waiting ${Date.now().toString()}`;
    await signIn(page, "stop", "agents");
    await openAgent(page, "Lead");
    await page.getByRole("radio", { name: "All" }).click();
    const conversation = page.getByRole("list", { name: "Conversation" });

    await send(page, text);
    await expect(conversation.getByText(`Partial for ${text}`)).toBeVisible();
    await send(page, waiting);
    await expect(
      conversation
        .getByRole("listitem")
        .filter({ hasText: waiting })
        .getByText("Sent after the current step"),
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

  test("sends attached files that the agent and the chat can open", async ({
    page,
  }) => {
    const text = `${FILES} ${Date.now().toString()}`;
    await signIn(page, "files", "agents");
    await openAgent(page, "Lead");
    const conversation = page.getByRole("list", { name: "Conversation" });

    await page.getByLabel("Files to attach").setInputFiles([
      {
        name: "dot.png",
        mimeType: "image/png",
        buffer: Buffer.from(PNG, "base64"),
      },
      {
        name: "big.log",
        mimeType: "text/plain",
        buffer: Buffer.alloc(24 * 1024 * 1024, "a"),
      },
    ]);
    const files = page.getByRole("list", { name: "Files to send" });
    await expect(files.getByText("dot.png")).toBeVisible();
    await expect(files.getByText("Uploading")).toHaveCount(0, {
      timeout: 30_000,
    });
    await send(page, text);

    const answer = conversation
      .getByRole("article", { name: "Lead" })
      .filter({ hasText: `Echo: [message` })
      .filter({ hasText: text });
    await expect(answer).toContainText("big.log");
    const echo = (await answer.textContent()) ?? "";
    expect(echo).toMatch(/\/attachments\/[0-9a-f-]+\/dot\.png \(image\/png, /);
    expect(echo).toMatch(
      /\/attachments\/[0-9a-f-]+\/big\.log \(text\/plain, 24 MB\)/,
    );

    const image = conversation.getByRole("img", { name: "dot.png" });
    await expect(image).toBeVisible();
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBe(1);
    const link = conversation.getByRole("link", { name: /big\.log/ });
    const response = await page.request.get(
      (await link.getAttribute("href")) ?? "",
    );
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("application/octet-stream");
    expect(response.headers()["content-disposition"]).toMatch(/^attachment;/);
    expect((await response.body()).byteLength).toBe(24 * 1024 * 1024);

    await page.reload();
    await expect(
      conversation.getByRole("img", { name: "dot.png" }),
    ).toBeVisible();
  });

  test("chat page has no WCAG AA violations", async ({ page }) => {
    await signIn(page, "a11y", "agents");
    await openAgent(page, "Lead");
    await expect(
      page.getByRole("list", { name: "Conversation" }).getByRole("listitem"),
    ).not.toHaveCount(0);

    const violations = await scanForA11yViolations(page);
    expect(summarizeViolations(violations)).toEqual([]);
  });
});
