import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";

import { describe, expect, it, vi } from "vite-plus/test";

import {
  githubAppMinted,
  mintGithubCommandToken,
  readGithubAppAccount,
  validateGithubAppCredential,
} from "@/server/integrations/githubApp";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const pem = privateKey.export({ type: "pkcs1", format: "pem" });

const credential = (fields: Record<string, unknown> = {}) =>
  JSON.stringify({
    appId: 123,
    installationId: "456",
    privateKey: pem,
    ...fields,
  });

type Call = {
  body: unknown;
  url: string;
  method: string;
  authorization: string | null;
};

function fakeGitHub(answers: Record<string, () => Response> = {}): {
  calls: Call[];
  fetch: typeof globalThis.fetch;
} {
  const calls: Call[] = [];
  const fetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
    const url =
      input instanceof Request
        ? input.url
        : input instanceof URL
          ? input.href
          : input;
    const method = init?.method ?? "GET";
    calls.push({
      url,
      body:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : undefined,
      method,
      authorization: new Headers(init?.headers).get("authorization"),
    });
    const key = `${method} ${url.replace("https://api.github.com", "")}`;
    const answer = answers[key];
    if (answer !== undefined) return Promise.resolve(answer());
    if (key === "POST /app/installations/456/access_tokens") {
      return Promise.resolve(
        Response.json({
          token: "ghs_installation",
          expires_at: "2026-01-01T10:00:00Z",
        }),
      );
    }
    if (key === "GET /app") {
      return Promise.resolve(Response.json({ slug: "my-app" }));
    }
    if (key === "GET /users/my-app%5Bbot%5D") {
      return Promise.resolve(Response.json({ id: 4242, login: "my-app[bot]" }));
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  });
  return { calls, fetch: fetch };
}

function decode(part: string | undefined): unknown {
  return JSON.parse(Buffer.from(part ?? "", "base64url").toString());
}

describe("githubAppMinted", () => {
  it("rejects non-App credentials", async () => {
    const { calls, fetch } = fakeGitHub();
    expect(
      (await githubAppMinted.mint("ghp_token", fetch, undefined)).isErr(),
    ).toBe(true);
    expect(validateGithubAppCredential("fake")).toBe(false);
    expect(validateGithubAppCredential(credential())).toBe(true);
    expect(githubAppMinted.routingKey("ghp_token")).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it("requests and verifies a fresh single-repository command token", async () => {
    const repo = "example/repo";
    const response = {
      token: "synthetic",
      expires_at: "2028-01-01T00:00:00Z",
      permissions: { issues: "read", metadata: "read" },
      repositories: [{ full_name: repo }],
    };
    const { calls, fetch } = fakeGitHub({
      "GET /repos/example/repo/installation": () => Response.json({ id: 456 }),
      "POST /app/installations/456/access_tokens": () =>
        Response.json(response),
    });
    const mint = (authorized = true) =>
      mintGithubCommandToken(credential(), fetch, repo, () =>
        Promise.resolve(authorized),
      );
    expect((await mint(false)).isErr()).toBe(true);
    expect(calls).toHaveLength(1);
    expect((await mint())._unsafeUnwrap()).toBe("synthetic");
    expect(calls.at(-1)?.body).toEqual({
      repositories: ["repo"],
    });
    response.permissions.issues = "write";
    expect((await mint())._unsafeUnwrap()).toBe("synthetic");
    response.repositories.push({ full_name: "example/other" });
    expect((await mint()).isErr()).toBe(true);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(3);
  });

  it("reads the account the app is installed on, not its bot", async () => {
    const account = async (body: unknown) =>
      readGithubAppAccount(
        credential(),
        fakeGitHub({
          "GET /app/installations/456": () => Response.json({ account: body }),
        }).fetch,
      );
    expect((await account({ login: "example-shop" }))._unsafeUnwrap()).toBe(
      "example-shop",
    );
    expect(
      (await account({ name: "Example Inc", slug: "ex" }))._unsafeUnwrap(),
    ).toBe("Example Inc");
    for (const name of [null, "Example Shop Inc"])
      expect(
        (await account({ login: "example-shop", name }))._unsafeUnwrap(),
      ).toBe("example-shop");
    expect((await account(null)).isErr()).toBe(true);
  });

  it("mints an installation token and reads the bot account", async () => {
    const { calls, fetch } = fakeGitHub();
    const minted = (
      await githubAppMinted.mint(credential(), fetch, undefined)
    )._unsafeUnwrap();
    expect(minted).toEqual({
      token: "ghs_installation",
      expiresAt: new Date("2026-01-01T10:00:00Z"),
      account: { id: 4242, login: "my-app[bot]" },
      routingKey: "456",
    });
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "POST https://api.github.com/app/installations/456/access_tokens",
      "GET https://api.github.com/app",
      "GET https://api.github.com/users/my-app%5Bbot%5D",
    ]);
    expect(calls[2]?.authorization).toBe("Bearer ghs_installation");

    const jwt = calls[0]?.authorization?.replace("Bearer ", "") ?? "";
    const [header, payload, signature] = jwt.split(".");
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    const claims = decode(payload) as { iat: number; exp: number; iss: string };
    expect(claims.iss).toBe("123");
    expect(claims.exp - claims.iat).toBe(540);
    expect(Math.abs(claims.iat - (Date.now() / 1000 - 60))).toBeLessThan(5);
    expect(
      verify(
        "sha256",
        Buffer.from(`${header ?? ""}.${payload ?? ""}`),
        createPublicKey(publicKey.export({ type: "spki", format: "pem" })),
        Buffer.from(signature ?? "", "base64url"),
      ),
    ).toBe(true);
    expect(githubAppMinted.routingKey(credential())).toBe("456");
  });

  it("reuses the bot account of an earlier mint", async () => {
    const { calls, fetch } = fakeGitHub();
    const previous = {
      token: "old",
      expiresAt: new Date(),
      account: { id: 4242, login: "my-app[bot]" },
    };
    const minted = (
      await githubAppMinted.mint(credential(), fetch, previous)
    )._unsafeUnwrap();
    expect(minted?.account).toEqual(previous.account);
    expect(calls).toHaveLength(1);
  });

  it("accepts a private key on one line", async () => {
    const { fetch } = fakeGitHub();
    const spaces = pem.trim().replaceAll("\n", " ");
    const escaped = pem.trim().replaceAll("\n", "\\n");
    for (const key of [spaces, escaped]) {
      const minted = await githubAppMinted.mint(
        credential({ privateKey: key }),
        fetch,
        undefined,
      );
      expect(minted._unsafeUnwrap()?.token).toBe("ghs_installation");
    }
  });

  it("names the missing or invalid field", async () => {
    const { calls, fetch } = fakeGitHub();
    const error = async (value: string) =>
      (await githubAppMinted.mint(value, fetch, undefined))._unsafeUnwrapErr();
    expect(await error("{not json")).toBe(
      "The GitHub App credential is not a JSON object.",
    );
    expect(await error(credential({ appId: undefined }))).toBe(
      "The GitHub App credential has no valid appId.",
    );
    expect(await error(credential({ installationId: "abc" }))).toBe(
      "The GitHub App credential has no valid installationId.",
    );
    expect(await error(credential({ privateKey: "" }))).toBe(
      "The GitHub App credential has no valid privateKey.",
    );
    expect(await error(credential({ privateKey: "not a key" }))).toBe(
      "The privateKey of the GitHub App credential is not a valid PEM key.",
    );
    const ed25519 = generateKeyPairSync("ed25519").privateKey.export({
      type: "pkcs8",
      format: "pem",
    });
    expect(await error(credential({ privateKey: ed25519 }))).toBe(
      "The privateKey of the GitHub App credential must be the app's RSA key.",
    );
    expect(calls).toEqual([]);
  });

  it("fails when GitHub's answer cannot be read", async () => {
    const { fetch } = fakeGitHub({
      "POST /app/installations/456/access_tokens": () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new Error("reset"));
            },
          }),
        ),
    });
    expect(
      (
        await githubAppMinted.mint(credential(), fetch, undefined)
      )._unsafeUnwrapErr(),
    ).toBe(
      "Could not read GitHub's answer to POST /app/installations/456/access_tokens while minting the app token.",
    );
  });

  it("returns GitHub's status and message", async () => {
    const { fetch } = fakeGitHub({
      "POST /app/installations/456/access_tokens": () =>
        Response.json({ message: "Bad credentials" }, { status: 401 }),
    });
    const error = (
      await githubAppMinted.mint(credential(), fetch, undefined)
    )._unsafeUnwrapErr();
    expect(error).toBe(
      "GitHub answered 401 to POST /app/installations/456/access_tokens while minting the app token: Bad credentials",
    );
    expect(error).not.toContain("eyJ");
  });
});
