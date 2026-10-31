import test from "@playwright/test";

const expect = test.expect;

const ORIGIN = "http://localhost:3000";

const securityHeaders = [
  "strict-transport-security",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
];

test.describe("Security headers", () => {
  test("every response carries the security headers", async ({ request }) => {
    const cases = [
      { url: "/", status: 200 },
      { url: "/no-such-page", status: 404 },
      { url: `${ORIGIN}//example.com/`, status: 308 },
      { url: "/api/rpc/no-such-procedure", status: 404 },
    ];

    for (const { url, status } of cases) {
      const response = await request.get(url, { maxRedirects: 0 });
      expect(response.status(), `${url} must answer ${status.toString()}`).toBe(
        status,
      );
      for (const header of securityHeaders) {
        expect(response.headers()[header], `${url} must set ${header}`).toEqual(
          expect.any(String),
        );
      }
    }
  });

  test("every document carries a nonce-based CSP", async ({ request }) => {
    const cases = [
      { url: "/", status: 200 },
      { url: "/no-such-page", status: 404 },
    ];

    for (const { url, status } of cases) {
      const response = await request.get(url, { maxRedirects: 0 });
      expect(response.status(), `${url} must answer ${status.toString()}`).toBe(
        status,
      );
      expect(response.headers()["content-type"]).toContain("text/html");
      const contentSecurityPolicy =
        response.headers()["content-security-policy"];
      expect(contentSecurityPolicy, `${url} must set a CSP`).toMatch(
        /script-src 'nonce-[^']+' 'strict-dynamic'/,
      );
      expect(contentSecurityPolicy).toContain("frame-ancestors 'none'");

      const nonce = /'nonce-([^']+)'/.exec(contentSecurityPolicy ?? "")?.[1];
      const document = await response.text();
      expect(document, `${url} scripts must use the CSP nonce`).toContain(
        `nonce="${nonce ?? ""}"`,
      );
    }
  });
});
