import test from "@playwright/test";

import { signIn, uniqueEmail } from "./helpers/signIn";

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

    const email = uniqueEmail("document", testInfo);

    await signIn(page, email);
    await expect(
      page.getByRole("heading", { name: "Agents", exact: true }),
    ).toBeVisible();

    const response = await page.request.get("/agents");
    const document = await response.text();

    expect(response.status()).toBe(200);
    expect(document).toContain("<html");
    expect(document).not.toContain("Loading your dashboard");
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(document).not.toContain(email);
  });
});
