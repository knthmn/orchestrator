import test, { type Page } from "@playwright/test";

import { getOtpFromEmail } from "./helpers/mailpit";
import { waitForHydration } from "./helpers/waitForHydration";

const expect = test.expect;

const ORIGIN = "http://localhost:3000";

test.describe("Document cacheability", () => {
  test("every document is no-store", async ({ request }) => {
    const urls = ["/", "/signin", "/dashboard"];

    for (const url of urls) {
      const response = await request.get(url, { maxRedirects: 0 });
      expect(response.status(), `${url} must be a document`).toBe(200);
      expect(
        response.headers()["cache-control"],
        `${url} must not be cacheable`,
      ).toBe("no-store");
    }
  });

  test("refusals and redirects are no-store", async ({ request }) => {
    const cases = [
      { url: "/no-such-page", status: 404 },
      { url: `${ORIGIN}//example.com/`, status: 308 },
      { url: "/api/rpc/no-such-procedure", status: 404 },
    ];

    for (const { url, status } of cases) {
      const response = await request.get(url, { maxRedirects: 0 });
      expect(response.status(), `${url} must answer ${status.toString()}`).toBe(
        status,
      );
      expect(
        response.headers()["cache-control"],
        `${url} must not be cacheable`,
      ).toContain("no-store");
    }
  });

  test("a rejected procedure call is no-store", async ({ request }) => {
    const response = await request.post("/api/rpc/self", {
      data: { json: {} },
    });

    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toContain("no-store");
  });

  test("an authenticated document carries no user data", async ({
    page,
  }, testInfo) => {
    test.setTimeout(30000);

    const projectSlug = testInfo.project.name
      .toLowerCase()
      .replace(/\s+/g, "-");
    const email = `document-${projectSlug}-${Date.now().toString()}@example.com`;

    await signIn(page, email);
    await expect(page.getByText(email)).toBeVisible();

    const response = await page.request.get("/dashboard");
    const document = await response.text();

    expect(response.status()).toBe(200);
    expect(document).toContain("<html");
    expect(document).not.toContain("Loading your dashboard");
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(document).not.toContain(email);
  });
});

async function signIn(page: Page, email: string) {
  await page.goto("/signin");
  await waitForHydration(page);
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  await page.getByRole("textbox", { name: /email/i }).press("Enter");

  const otp = await getOtpFromEmail(email);
  await page.locator("input[data-slot='input-otp']").fill(otp);
  await page.getByRole("button", { name: /verify and sign in/i }).click();

  await expect(page).toHaveURL(/\/dashboard/);
}
