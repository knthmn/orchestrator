import test from "@playwright/test";

import {
  ATTENTION_REASON_MAX_LENGTH,
  ATTENTION_REFRESH_MS,
} from "../src/definitions/attention.defn";
import {
  chatMessages,
  type FakeEndpoint,
  lastUserText,
  startFakeEndpoint,
  systemText,
} from "../src/server/testFakeEndpoint";
import { send, signIn, useEndpointAsDefaultPool } from "./helpers/chat";

const expect = test.expect;
const NAME = "Workspace coordinator";
const ATTENTION = (
  "A release decision is needed. " +
  "Confirm the remaining checks before proceeding. ".repeat(30)
).slice(0, ATTENTION_REASON_MAX_LENGTH);

async function* hold(text: string, releases: (() => void)[]) {
  yield text;
  await new Promise<void>((resolve) => {
    releases.push(resolve);
  });
}

test.describe("Agent workspace @desktop", () => {
  test.setTimeout(90000);
  let endpoint: FakeEndpoint;
  const releases: (() => void)[] = [];

  test.beforeAll(async ({ browser }) => {
    endpoint = await startFakeEndpoint({
      modelIds: ["echo"],
      answer: (body) => {
        const text = lastUserText(body);
        if (systemText(body).includes('You are the subagent "')) {
          return text.includes("API")
            ? hold("Checking request and response contracts.", releases)
            : "The test plan covers the success and failure paths.";
        }
        if (chatMessages(body).at(-1)?.role === "tool") {
          return hold("Organizing the results so far.", releases);
        }
        if (text === "Flag the release decision")
          return {
            toolCalls: [
              { name: "require_attention", arguments: { reason: ATTENTION } },
            ],
          };
        if (text === "Run parallel checks") {
          return {
            toolCalls: [
              {
                name: "subagent",
                arguments: {
                  action: "spawn",
                  name: "review-api",
                  task: "Review the API contracts and validation paths",
                },
              },
              {
                name: "subagent",
                arguments: {
                  action: "spawn",
                  name: "verify-tests",
                  task: "Verify the test plan for the release",
                },
              },
            ],
          };
        }
        if (text === "Review the release checklist") {
          return (
            'The API review and test checks can run in parallel.\n\n```typescript\nconst checklist = ["request validation", "response contracts", "failure paths"];\nconst preview = "' +
            "sample-content-".repeat(18) +
            '";\n```\n\nI will collect the findings before summarizing the release.'
          );
        }
        return "The findings are ready for review.";
      },
    });
    await useEndpointAsDefaultPool(browser, endpoint.baseUrl);
  });

  test.afterAll(async () => {
    for (const release of releases) release();
    await endpoint.close();
  });

  test("renders the conversation and subagent workspace across widths", async ({
    page,
    browser,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, "workspace", "agents");
    await expect(page).toHaveURL(/\/agents$/);
    const origin = new URL(page.url()).origin;
    const profile = await page.request.post(`${origin}/api/auth/update-user`, {
      data: { name: "Taylor Morgan" },
      headers: { origin },
    });
    expect(profile.status()).toBe(200);
    let mode: "error" | "pass" = "error";
    let releaseQuery: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      releaseQuery = resolve;
    });
    await page.route("**/api/rpc/desks/subagents**", async (route) => {
      await gate;
      if (mode === "pass") await route.continue();
      else
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            json: {
              defined: false,
              code: "INTERNAL_SERVER_ERROR",
              status: 503,
              message: "Unavailable",
            },
          }),
        });
    });
    await page.getByRole("button", { name: "Create agent" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Name").fill(NAME);
    await dialog
      .getByLabel("Role")
      .fill("Coordinates research and release checks");
    await dialog.getByRole("button", { name: "Create agent" }).click();
    await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
    await page.addStyleTag({
      content:
        '[aria-label="Open TanStack Devtools"] { display: none !important; }',
    });
    const messages = page.getByRole("region", {
      name: "Messages",
      exact: true,
    });
    const rail = page.getByRole("complementary");
    await expect(rail.getByRole("status")).toHaveText("Loading subagents");
    const pendingChat = await messages.boundingBox();
    const pendingRail = await rail.boundingBox();
    await page.screenshot({ path: testInfo.outputPath("loading-1280.png") });
    releaseQuery();
    await expect(rail.getByRole("alert")).toContainText(
      "The subagents could not be loaded.",
      { timeout: 15000 },
    );
    expect(await messages.boundingBox()).toEqual(pendingChat);
    expect(await rail.boundingBox()).toEqual(pendingRail);
    await page.screenshot({ path: testInfo.outputPath("error-1280.png") });
    mode = "pass";
    await rail.getByRole("button", { name: "Retry" }).click();
    await expect(rail).toContainText("No subagents yet");
    expect(await messages.boundingBox()).toEqual(pendingChat);
    expect(await rail.boundingBox()).toEqual(pendingRail);
    await page.screenshot({ path: testInfo.outputPath("empty-1280.png") });
    await page.getByRole("radio", { name: "All", exact: true }).click();
    await send(page, "Review the release checklist");
    await expect
      .poll(() => endpoint.bodies.length, { timeout: 30000 })
      .toBeGreaterThan(0);
    await expect(
      page.getByText("The API review and test checks can run in parallel."),
    ).toBeVisible();
    await send(page, "Run parallel checks");
    await expect(
      page
        .getByRole("complementary")
        .getByRole("link", { name: /^review-api/ }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("complementary")
        .getByRole("link", { name: /^verify-tests/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Stop answer", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: "Agent details" }),
    ).toContainText("Working", { timeout: 10000 });
    await expect(page.getByText("Organizing the results so far.")).toBeVisible({
      timeout: 30000,
    });
    await page.screenshot({ path: testInfo.outputPath("populated-1280.png") });
    expect(await messages.boundingBox()).toEqual(pendingChat);
    expect(await rail.boundingBox()).toEqual(pendingRail);
    for (const width of [1024, 900, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(rail).toBeHidden();
      await expect(
        page.getByRole("button", { name: /^Subagents:/ }),
      ).toBeVisible();
      const dimensions = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
        log:
          document.querySelector("[data-slot=message-scroller-viewport]")
            ?.clientHeight ?? 0,
      }));
      expect(dimensions.content).toBeLessThanOrEqual(dimensions.width);
      expect(dimensions.log).toBeGreaterThan(160);
      await page.mouse.move(0, 0);
      await page.screenshot({
        path: testInfo.outputPath(`workspace-${String(width)}.png`),
      });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: testInfo.outputPath("populated-1440.png") });
    await page
      .getByRole("complementary")
      .getByRole("link", { name: /^review-api/ })
      .click();
    await expect(
      page.getByRole("heading", { name: "review-api" }),
    ).toBeVisible();
    await expect(
      page.getByText("Checking request and response contracts."),
    ).toBeVisible({ timeout: 30000 });
    await page.screenshot({ path: testInfo.outputPath("transcript-1440.png") });
    await page
      .getByRole("navigation", { name: "Main" })
      .getByRole("link", { name: /^Agents/ })
      .click();
    await page.getByRole("button", { name: "Create agent" }).click();
    const attentionDialog = page.getByRole("dialog");
    await attentionDialog
      .getByLabel("Name")
      .fill("ReleaseCoordinator".repeat(3));
    await attentionDialog
      .getByLabel("Role")
      .fill(
        "Coordinates the release checks and records the remaining decisions for the team",
      );
    await attentionDialog.getByRole("button", { name: "Create agent" }).click();
    await expect(
      page.getByRole("heading", { name: "ReleaseCoordinator".repeat(3) }),
    ).toBeVisible();
    await send(page, "Flag the release decision");
    await expect
      .poll(
        () =>
          endpoint.bodies.some(
            (body) => lastUserText(body) === "Flag the release decision",
          ),
        { timeout: 30000 },
      )
      .toBe(true);
    await expect(
      page.getByRole("status", { name: "Attention status" }),
    ).toContainText(ATTENTION, { timeout: ATTENTION_REFRESH_MS * 3 });
    const touch = await browser.newContext({
      viewport: { width: 390, height: 600 },
      isMobile: true,
      hasTouch: true,
      storageState: await page.context().storageState(),
    });
    try {
      const mobile = await touch.newPage();
      await mobile.goto(page.url());
      await expect(
        mobile.getByRole("status", { name: "Attention status" }),
      ).toContainText(ATTENTION, { timeout: ATTENTION_REFRESH_MS * 3 });
      await expect(
        mobile.getByRole("textbox", { name: "Your message" }),
      ).toBeVisible();
      await mobile.addStyleTag({
        content:
          '[aria-label="Open TanStack Devtools"] { display: none !important; }',
      });
      const visibleDetails = await mobile
        .getByRole("region", { name: "Agent details" })
        .boundingBox();
      const visibleAttention = await mobile
        .getByRole("status", { name: "Attention status" })
        .boundingBox();
      expect(visibleAttention).not.toBeNull();
      expect(visibleDetails).not.toBeNull();
      expect(
        (visibleAttention?.y ?? 0) + (visibleAttention?.height ?? 0),
      ).toBeLessThanOrEqual(
        (visibleDetails?.y ?? 0) + (visibleDetails?.height ?? 0),
      );
      const dimensions = await mobile.evaluate(() => ({
        width: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth,
        log:
          document.querySelector("[data-slot=message-scroller-viewport]")
            ?.clientHeight ?? 0,
      }));
      expect(dimensions.content).toBeLessThanOrEqual(dimensions.width);
      await mobile.screenshot({
        path: testInfo.outputPath("touch-short-attention-390.png"),
      });
      expect(dimensions.log).toBeGreaterThan(160);
      await expect(
        mobile.getByRole("textbox", { name: "Your message" }),
      ).toHaveAccessibleDescription(/ReleaseCoordinator/);

      const moreReason = mobile.getByRole("button", {
        name: "Show full reason",
      });
      await moreReason.click();
      const collapseReason = mobile.getByRole("button", {
        name: "Collapse reason",
      });
      await expect(collapseReason).toHaveAttribute("aria-expanded", "true");
      await expect(
        mobile.getByRole("textbox", { name: "Your message" }),
      ).toBeVisible();
      expect(
        await mobile.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await collapseReason.click();
      await mobile
        .getByRole("button", { name: "Agent details", exact: true })
        .click();
      const details = mobile.getByRole("dialog", {
        name: "Agent details",
        exact: true,
      });
      await expect(
        details.getByText(
          "Coordinates the release checks and records the remaining decisions for the team",
        ),
      ).toBeVisible();
      await expect(
        details.getByRole("link", { name: "Organization" }),
      ).toBeVisible();
      await expect(details).toHaveCSS("opacity", "1");
      await mobile.screenshot({
        path: testInfo.outputPath("touch-short-details-390.png"),
      });
      await details.getByRole("button", { name: "Close", exact: true }).click();
      await expect(
        mobile.getByRole("button", { name: "Agent details", exact: true }),
      ).toBeFocused();
      const codeReason =
        "```typescript\n" +
        Array.from(
          { length: 20 },
          (_, index) => `check${String(index)}();`,
        ).join("\n") +
        "\n```";
      await mobile.route("**/api/rpc/desks/agentAttention**", async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { json: { reason: string } };
        body.json.reason = codeReason;
        await route.fulfill({ response, json: body });
      });
      await mobile.reload();
      await mobile.addStyleTag({
        content:
          '[aria-label="Open TanStack Devtools"] { display: none !important; }',
      });
      const codeToggle = mobile.getByRole("button", {
        name: "Show full reason",
      });
      await expect(codeToggle).toHaveAttribute("aria-expanded", "false");
      const reasonId = await codeToggle.getAttribute("aria-controls");
      const codeBody = mobile.locator(`[id="${reasonId ?? ""}"]`);
      const bounds = await codeBody.evaluate((element) => ({
        height: element.getBoundingClientRect().height,
        line: Number.parseFloat(getComputedStyle(element).lineHeight),
      }));
      expect(bounds.height).toBeLessThanOrEqual(bounds.line * 2 + 1);
      await mobile.screenshot({
        path: testInfo.outputPath("touch-short-code-attention-390.png"),
      });
      await codeToggle.click();
      await expect(
        mobile.getByRole("button", { name: "Collapse reason" }),
      ).toHaveAttribute("aria-expanded", "true");
      expect(
        await codeBody.evaluate(
          (element) => element.getBoundingClientRect().height,
        ),
      ).toBeGreaterThan(bounds.height);
      const expandedDetails = mobile.getByRole("region", {
        name: "Agent details",
      });
      await expandedDetails.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      await expect(
        mobile.getByRole("textbox", { name: "Your message" }),
      ).toBeVisible();
      expect(
        await mobile.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    } finally {
      await touch.close();
    }
  });
});
