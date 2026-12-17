import test, { type Page, type Locator } from "@playwright/test";

import { scanForA11yViolations, summarizeViolations } from "./helpers/a11y";
import { signIn } from "./helpers/chat";
import { chooseOption } from "./helpers/select";
import { uniqueSuffix } from "./helpers/uniqueSuffix";

const expect = test.expect;

test("keeps Monitoring filters after reload", async ({ page }) => {
  await signIn(page, "monitoring", "monitoring");
  await expect(
    page.getByRole("heading", { name: "Monitoring", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/monitoring\/system/);
  const sections = page.getByRole("navigation", {
    name: "Monitoring sections",
  });
  await expect(sections.getByRole("link", { name: "System" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await sections.getByRole("link", { name: "Agents" }).click();
  await expect(page).toHaveURL(/\/monitoring\/agents/);
  await expect(sections.getByRole("link", { name: "Agents" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.getByRole("button", { name: "Range: 24 hours" }).click();
  await page.getByRole("button", { name: "7 days", exact: true }).click();
  await chooseOption(page, page.getByLabel(/^Group by:/), "Model");
  await expect(page).toHaveURL(/group=model/);
  const deepLink = new URL(page.url());
  deepLink.searchParams.set("scope", "[]");
  await page.goto(deepLink.toString());
  await page.reload();
  await expect(page.getByLabel(/^Range:/)).toContainText("7 days");
  await expect(page.getByLabel(/^Group by:/)).toContainText("Model");
  await expect(
    page.getByText("Machines are not grouped by model."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Output tokens per hour" }),
  ).toBeVisible();
  expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
  await sections.getByRole("link", { name: "System" }).click();
  await expect(page).toHaveURL(/\/monitoring\/system$/);
  await expect(page.getByLabel(/^Group by:/)).toHaveCount(0);
  await sections.getByRole("link", { name: "Agents" }).click();
  await expect(page.getByLabel(/^Group by:/)).toContainText("Model");
  await sections.getByRole("link", { name: "Plans" }).click();
  await expect(page).toHaveURL(/\/monitoring\/plans$/);
  await expect(page.getByText("No plan quota yet")).toBeVisible();
  expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
  await page.goto("/monitoring?group=scope&range=1h");
  await expect(page).toHaveURL(/\/monitoring\/agents\?/);
  await expect(page.getByLabel(/^Group by:/)).toContainText("Scope");
  await page.goto("/monitoring?range=7d");
  await expect(page).toHaveURL(/\/monitoring\/system\?range=7d$/);
  await expect(sections.getByRole("link", { name: "System" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(summarizeViolations(await scanForA11yViolations(page))).toEqual([]);
});

test("inspects a stopped machine and follows its one-hour filter", async ({
  page,
  isMobile,
}) => {
  await signIn(page, "machine-graphs", "agents");
  const name = `Graph fixture ${uniqueSuffix()}`;
  await page.getByRole("button", { name: "Create agent" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create agent" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  const id = new URL(page.url()).pathname.split("/").at(-1);
  await openDetails(page, isMobile);
  const trigger = page.getByRole("button", { name: "Show Memory history" });
  await expect(trigger).toContainText("Machine off");
  await expect(trigger).toHaveAccessibleDescription("Machine off");
  await inspectFact(page, trigger, isMobile);
  const link = page.getByRole("link", { name: "Open agent in Monitoring" });
  await expect(link).toBeVisible();
  await expect(page.getByRole("heading", { name: "Last hour" })).toBeVisible();
  await link.click();
  await expect(
    page.getByRole("heading", { name: "Monitoring", exact: true }),
  ).toBeVisible();
  expect(new URL(page.url()).searchParams.get("agent")).toBe(
    JSON.stringify([id]),
  );
  await expect(page.getByLabel(/^Agents:/)).toContainText(name);
  expect(new URL(page.url()).searchParams.get("range")).toBe("1h");
});

async function openDetails(page: Page, touch: boolean) {
  const container = touch
    ? page.getByRole("dialog", { name: "Subagents and details" })
    : page.getByRole("complementary", { name: "Subagents and details" });
  if (touch) await page.getByRole("button", { name: /^Subagents/ }).click();
  await container.getByRole("tab", { name: "Details" }).click();
}

async function inspectFact(page: Page, trigger: Locator, touch: boolean) {
  if (touch) await trigger.tap();
  else {
    await page.keyboard.press("Tab");
    await trigger.focus();
  }
}
