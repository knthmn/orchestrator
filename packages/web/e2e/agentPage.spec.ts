import test, { type Page } from "@playwright/test";

import { ATTENTION_REFRESH_MS } from "../src/definitions/attention.defn";
import {
  chatMessages,
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  systemText,
} from "../src/server/testFakeEndpoint";
import { chooseView, send, signIn, useEndpointAsPool } from "./helpers/chat";
import { chooseOption } from "./helpers/select";

const expect = test.expect;

const LONG = "[long]";
const ATTENTION = "[attention]";
const LONG_ATTENTION = "A decision is needed about the implementation. "
  .repeat(12)
  .slice(0, 500);
const SPAWN = "[spawn]";
const SPAWN_LONG = "[spawnlong]";
const QUICK_TASK = "Count the files in the project";
const SLOW_TASK = "Watch the build until it ends";

async function createAgent(page: Page, slug: string, chosenName?: string) {
  const name = chosenName ?? `Pager ${slug} ${Date.now().toString()}`;
  await signIn(page, slug, "agents");
  await page.getByRole("button", { name: "Create agent" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await chooseOption(
    page,
    dialog.getByRole("combobox", { name: "Scope", exact: true }),
    "General",
  );
  await dialog.getByLabel("Role").fill("Tests the agent page");
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return name;
}

const isSubagent = (body: unknown) =>
  systemText(body).includes(
    "You work on one task for the agent that started you",
  );

// The tests share one fake endpoint and its held answers, so they take turns.
test.describe("Agent page", () => {
  test.describe.configure({ mode: "serial" });
  let endpoint: FakeEndpoint;
  const holds: (() => void)[] = [];
  const subagentHolds: (() => void)[] = [];
  const longAnswer = () =>
    (async function* () {
      for (let line = 1; line <= 60; line += 1) {
        yield `Line ${String(line)} of the first part.\n\n`;
      }
      await new Promise<void>((resolve) => {
        holds.push(resolve);
      });
      for (let line = 1; line <= 30; line += 1) {
        yield `Line ${String(line)} of the second part.\n\n`;
      }
    })();

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const text = lastUserText(body);
        if (isSubagent(body)) {
          if (text.includes(SLOW_TASK)) {
            return (async function* () {
              yield "Watching the build";
              await new Promise<void>((resolve) => {
                subagentHolds.push(resolve);
              });
            })();
          }
          return `Done: ${text}`;
        }
        const messages = chatMessages(body);
        if (messages.at(-1)?.role === "tool") {
          const spawnedLong = messages
            .filter((message) => message.role === "user")
            .some((message) =>
              JSON.stringify(message.content).includes(SPAWN_LONG),
            );
          return spawnedLong ? longAnswer() : "Started.";
        }
        if (text.startsWith(SPAWN_LONG)) {
          return {
            toolCalls: [
              {
                name: "subagent",
                arguments: { action: "spawn", name: "slow", task: SLOW_TASK },
              },
            ],
          };
        }
        if (text.startsWith(SPAWN)) {
          return {
            toolCalls: [
              {
                name: "subagent",
                arguments: { action: "spawn", name: "quick", task: QUICK_TASK },
              },
              {
                name: "subagent",
                arguments: { action: "spawn", name: "slow", task: SLOW_TASK },
              },
            ],
          };
        }
        if (text.startsWith(ATTENTION))
          return {
            toolCalls: [
              {
                name: "require_attention",
                arguments: { reason: LONG_ATTENTION },
              },
            ],
          };
        if (text.startsWith(LONG)) return longAnswer();
        return `Echo: ${text}`;
      },
    });
    await useEndpointAsPool(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    for (const release of [...holds, ...subagentHolds]) release();
    await endpoint.close();
  });

  test("keeps long identity and attention usable at 390px", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const name = await createAgent(
      page,
      "long-header",
      "A".repeat(47) + String(Date.now()),
    );
    await send(page, ATTENTION);
    await expect(
      page.getByRole("status", { name: "Attention status" }),
    ).toContainText(LONG_ATTENTION, { timeout: ATTENTION_REFRESH_MS * 3 });
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Agent header" })
        .getByRole("link", { name: "General" }),
    ).toBeVisible();
    const dimensions = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      content: document.documentElement.scrollWidth,
      messages:
        document.querySelector("[data-slot=message-scroller-viewport]")
          ?.clientHeight ?? 0,
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.width);
    expect(dimensions.messages).toBeGreaterThan(150);
    await page.setViewportSize({ width: 390, height: 600 });
    await page.getByRole("button", { name: "Show full reason" }).click();
    const notice = page.locator("[data-slot=attention-notice]");
    await page.getByRole("button", { name: "Collapse reason" }).focus();
    await page.keyboard.press("PageDown");
    await expect
      .poll(() => notice.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await expect(page.getByLabel("Your message")).toBeInViewport();
    await page.getByRole("button", { name: /^Subagents/ }).click();
    const fullDetails = page.getByRole("dialog", {
      name: "Subagents and details",
    });
    await expect(
      fullDetails.getByText("Machine", { exact: true }),
    ).toBeVisible();
    await fullDetails
      .getByRole("button", { name: "Close", exact: true })
      .click();
    await expect(page.getByLabel("Your message")).toBeVisible();
  });

  test("keeps the header and composer in place and scrolls the conversation on its own", async ({
    page,
  }) => {
    const name = await createAgent(page, "scroll");
    await chooseView(page, "All");
    const viewport = page.getByRole("region", { name: "Messages" });
    const scrollButton = page.getByRole("button", {
      name: "Scroll to the latest message",
    });
    const distanceToEnd = () =>
      viewport.evaluate(
        (element) =>
          element.scrollHeight - element.scrollTop - element.clientHeight,
      );

    await send(page, `${LONG} ${Date.now().toString()}`);
    const conversation = page.getByRole("list", { name: "Conversation" });
    await expect(
      conversation.getByText("Line 60 of the first part."),
    ).toBeVisible();
    await expect.poll(distanceToEnd).toBeLessThan(10);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(page.getByRole("heading", { name })).toBeInViewport();
    await expect(page.getByLabel("Your message")).toBeInViewport();
    await expect(scrollButton).toBeHidden();

    await viewport.hover();
    await page.mouse.wheel(0, -600);
    await expect(scrollButton).toBeVisible();
    const scrolledTo = await viewport.evaluate((element) => element.scrollTop);
    holds.shift()?.();
    await expect(
      conversation.getByText("Line 30 of the second part."),
    ).toBeAttached();
    expect(await viewport.evaluate((element) => element.scrollTop)).toBe(
      scrolledTo,
    );

    await scrollButton.click();
    await expect.poll(distanceToEnd).toBeLessThan(10);
    await expect(scrollButton).toBeHidden();
    const lastLine = await conversation
      .getByText("Line 30 of the second part.")
      .boundingBox();
    const composer = await page
      .getByRole("form", { name: "Write a message" })
      .boundingBox();
    expect((lastLine?.y ?? 0) + (lastLine?.height ?? 0)).toBeLessThanOrEqual(
      composer?.y ?? 0,
    );
  });

  test("keeps following the chat that streamed while a transcript was open", async ({
    page,
  }) => {
    await createAgent(page, "follow");
    await chooseView(page, "All");
    const viewport = page.getByRole("region", { name: "Messages" });
    const conversation = page.getByRole("list", { name: "Conversation" });

    await send(page, `${SPAWN_LONG} ${Date.now().toString()}`);
    await expect(
      conversation.getByText("Line 60 of the first part."),
    ).toBeVisible();
    const rail = page.getByRole("complementary", {
      name: "Subagents and details",
    });
    await rail.getByRole("tab", { name: /^Subagents/ }).click();
    await rail.getByRole("link", { name: /^slow/ }).click();
    await expect(page.getByRole("heading", { name: "slow" })).toBeVisible();
    holds.shift()?.();
    await expect(
      page
        .getByRole("list", { name: "Conversation", includeHidden: true })
        .getByText("Line 30 of the second part."),
    ).toBeAttached();
    await page.getByRole("link", { name: "Return to main agent" }).click();

    await expect(viewport).toBeFocused();
    await expect(
      conversation.getByText("Line 30 of the second part."),
    ).toBeInViewport();
    await expect(
      page.getByRole("button", { name: "Scroll to the latest message" }),
    ).toBeHidden();
  });

  test("lists subagents, opens their transcripts and stops a working one", async ({
    page,
  }) => {
    const name = await createAgent(page, "subagents");

    await send(page, `${SPAWN} ${Date.now().toString()}`);
    const panel = page.getByRole("complementary", {
      name: "Subagents and details",
    });
    await panel.getByRole("tab", { name: /^Subagents/ }).click();
    const quick = panel.getByRole("link", { name: /^quick/ });
    const slow = panel.getByRole("link", { name: /^slow/ });
    await expect(quick).toContainText(QUICK_TASK);
    await expect(quick).toHaveAccessibleDescription(`Started by ${name}`);
    await expect(slow).toContainText("Working");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight <= window.innerHeight,
      ),
    ).toBe(true);
    await expect(
      page
        .getByRole("list", { name: "Conversation" })
        .getByRole("article", { name: "Report from subagent quick" }),
    ).toContainText(`Done: ${QUICK_TASK}`);

    await quick.click();
    await expect(page).toHaveURL(/subagent=\d+/);
    await expect(page.getByRole("heading", { name: "quick" })).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: "Transcript of quick" })
        .getByText(`Done: ${QUICK_TASK}`),
    ).toBeVisible();
    await expect(page.getByLabel("Your message")).toBeHidden();
    await expect(quick).toHaveAttribute("aria-current", "page");

    await page.getByRole("link", { name: "Return to main agent" }).click();
    await expect(page.getByLabel("Your message")).toBeVisible();
    await expect(page).not.toHaveURL(/subagent=/);

    await slow.click();
    await page.reload();
    await expect(page.getByRole("heading", { name: "slow" })).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: "Transcript of slow" })
        .getByText("Watching the build"),
    ).toBeVisible();
    await page.getByRole("button", { name: "Stop subagent" }).click();
    await expect(slow).toContainText("Idle");
    await expect(
      page.getByRole("button", { name: "Stop subagent" }),
    ).toBeHidden();

    await page.goBack();
    await expect(page.getByLabel("Your message")).toBeVisible();
  });

  test("opens the subagents from a sheet and manages the agent from its menu on a narrow screen", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await createAgent(page, "narrow");

    await send(page, `${SPAWN} ${Date.now().toString()}`);
    await expect(
      page.getByRole("complementary", { name: "Subagents and details" }),
    ).toBeHidden();
    await page.getByRole("button", { name: /^Subagents: 2/ }).click();
    const sheet = page.getByRole("dialog", { name: "Subagents and details" });
    await sheet.getByRole("tab", { name: /^Subagents/ }).click();
    await expect(sheet.getByRole("link", { name: /^quick/ })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight <= window.innerHeight,
      ),
    ).toBe(true);
    await sheet.getByRole("link", { name: /^quick/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("heading", { name: "quick" })).toBeVisible();
    await page.getByRole("link", { name: "Return to main agent" }).click();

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
  });
});
