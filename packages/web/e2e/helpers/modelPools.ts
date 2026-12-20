import { expect, type Page } from "@playwright/test";

export async function modelRow(
  page: Page,
  tab: "Connections" | "Model pools",
  name: string,
) {
  await page.getByRole("tab", { name: tab }).click();
  const search = page.getByRole("searchbox", {
    name:
      tab === "Connections"
        ? "Search connections or providers"
        : "Search pools or models",
  });
  const actions = page.getByRole("button", {
    name: `Actions for ${name}`,
    exact: true,
  });
  await expect(search.or(actions).first()).toBeVisible();
  if (await search.isVisible()) await search.fill(name);
  const row = page.getByRole("listitem").filter({ has: actions });
  await expect(row).toBeVisible();
  return row;
}

export async function modelDetails(
  page: Page,
  tab: "Connections" | "Model pools",
  name: string,
) {
  const row = await modelRow(page, tab, name);
  const details = row.getByRole("button", {
    name: `Details for ${name}`,
    exact: true,
  });
  if ((await details.getAttribute("aria-expanded")) === "false")
    await details.click();
  await expect(details).toHaveAttribute("aria-expanded", "true");
  return row;
}

export async function openNewPool(page: Page) {
  await page.getByRole("tab", { name: "Model pools" }).click();
  await page.getByRole("button", { name: "New pool", exact: true }).click();
}
