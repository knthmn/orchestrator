import { randomBytes } from "node:crypto";

import { pkceChallenge } from "./oauthProtocol";

export const FAKE_ISSUER = "https://auth.example.test";

export type FakeAccount = { sub: string; email: string };

type Grant = {
  account: FakeAccount;
  clientId: string;
  scope: string;
  redirectUri: string;
  challenge: string | null;
  nonce: string | null;
};

export type FakeOAuthOptions = {
  clientId?: string;
  clientSecret?: string;
  issueRefreshToken?: boolean;
  rotateRefreshTokens?: boolean;
  expiresIn?: number | null;
  grantedScope?: string | null;
  refreshError?: string | null;
  tokenError?: string | null;
  refreshGate?: Promise<void> | null;
  fixedAccessToken?: string | null;
  afterCodeExchange?: (() => Promise<void>) | null;
};

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function startFakeOAuthProvider(initial: FakeOAuthOptions = {}) {
  const options: Required<FakeOAuthOptions> = {
    clientId: "synthetic-client",
    // Synthetic client secret of the in-process fake OAuth provider used only by tests.
    // bearer:disable javascript_lang_hardcoded_secret
    clientSecret: "synthetic-client-secret",
    issueRefreshToken: true,
    rotateRefreshTokens: false,
    expiresIn: 3600,
    grantedScope: null,
    refreshError: null,
    tokenError: null,
    refreshGate: null,
    fixedAccessToken: null,
    afterCodeExchange: null,
    ...initial,
  };
  const codes = new Map<string, Grant>();
  const refreshTokens = new Map<string, Grant>();
  const accessTokens = new Map<string, FakeAccount>();
  const revoked: string[] = [];
  const calls = { token: 0, refresh: 0, revoke: 0, userinfo: 0 };
  const seenSecrets: string[] = [];

  function token(prefix: string) {
    return `${prefix}-${randomBytes(12).toString("hex")}`;
  }

  function authorize(url: string, account: FakeAccount) {
    const parsed = new URL(url);
    const params = parsed.searchParams;
    const code = token("code");
    codes.set(code, {
      account,
      clientId: params.get("client_id") ?? "",
      scope: params.get("scope") ?? "",
      redirectUri: params.get("redirect_uri") ?? "",
      challenge: params.get("code_challenge"),
      nonce: params.get("nonce"),
    });
    return { code, state: params.get("state") ?? "" };
  }

  function json(status: number, body: object) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  function client(headers: Headers, body: URLSearchParams) {
    const basic = headers.get("authorization");
    if (basic?.startsWith("Basic ")) {
      const [id, secret] = Buffer.from(basic.slice(6), "base64")
        .toString()
        .split(":")
        .map((part) => decodeURIComponent(part.replaceAll("+", " ")));
      return { id, secret };
    }
    return {
      id: body.get("client_id") ?? undefined,
      secret: body.get("client_secret") ?? undefined,
    };
  }

  function issue(grant: Grant, refresh: string | null) {
    const accessToken = options.fixedAccessToken ?? token("access");
    accessTokens.set(accessToken, grant.account);
    let refreshToken: string | null = null;
    if (refresh === null && options.issueRefreshToken) {
      refreshToken = token("refresh");
    } else if (refresh !== null && options.rotateRefreshTokens) {
      refreshTokens.delete(refresh);
      refreshToken = token("refresh");
    }
    if (refreshToken !== null) refreshTokens.set(refreshToken, grant);
    return json(200, {
      access_token: accessToken,
      token_type: "Bearer",
      ...(options.expiresIn === null ? {} : { expires_in: options.expiresIn }),
      ...(refreshToken === null ? {} : { refresh_token: refreshToken }),
      scope: options.grantedScope ?? grant.scope,
      ...(grant.scope.split(" ").includes("openid")
        ? {
            id_token: [
              encode({ alg: "none" }),
              encode({
                iss: FAKE_ISSUER,
                aud: grant.clientId,
                sub: grant.account.sub,
                email: grant.account.email,
                nonce: grant.nonce,
                exp: Math.floor(Date.now() / 1000) + 600,
              }),
              "",
            ].join("."),
          }
        : {}),
    });
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.origin !== FAKE_ISSUER) return new Response("", { status: 404 });
    if (url.pathname === "/.well-known/openid-configuration")
      return json(200, {
        issuer: FAKE_ISSUER,
        authorization_endpoint: `${FAKE_ISSUER}/authorize`,
        token_endpoint: `${FAKE_ISSUER}/token`,
        revocation_endpoint: `${FAKE_ISSUER}/revoke`,
        userinfo_endpoint: `${FAKE_ISSUER}/userinfo`,
      });
    if (url.pathname === "/userinfo") {
      calls.userinfo += 1;
      const account = accessTokens.get(
        request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "",
      );
      return account
        ? json(200, { id: account.sub, profile: { email: account.email } })
        : json(401, { error: "invalid_token" });
    }
    const body = new URLSearchParams(await request.text());
    const caller = client(request.headers, body);
    if (caller.secret !== undefined) seenSecrets.push(caller.secret);
    if (url.pathname === "/revoke") {
      calls.revoke += 1;
      const value = body.get("token") ?? "";
      revoked.push(value);
      refreshTokens.delete(value);
      accessTokens.delete(value);
      return new Response("", { status: 200 });
    }
    if (url.pathname !== "/token") return new Response("", { status: 404 });
    // The test-only fake OAuth provider compares a synthetic client secret.
    // bearer:disable javascript_lang_observable_timing
    if (
      caller.id !== options.clientId ||
      caller.secret !== options.clientSecret
    )
      return json(401, { error: "invalid_client" });
    if (body.get("grant_type") === "authorization_code") {
      calls.token += 1;
      if (options.tokenError !== null)
        return json(400, { error: options.tokenError });
      const grant = codes.get(body.get("code") ?? "");
      codes.delete(body.get("code") ?? "");
      if (
        !grant ||
        grant.redirectUri !== body.get("redirect_uri") ||
        (grant.challenge !== null &&
          grant.challenge !== pkceChallenge(body.get("code_verifier") ?? ""))
      )
        return json(400, { error: "invalid_grant" });
      const issued = issue(grant, null);
      await options.afterCodeExchange?.();
      return issued;
    }
    if (body.get("grant_type") === "refresh_token") {
      calls.refresh += 1;
      if (options.refreshGate !== null) await options.refreshGate;
      if (options.refreshError !== null)
        return json(400, { error: options.refreshError });
      const refresh = body.get("refresh_token") ?? "";
      const grant = refreshTokens.get(refresh);
      if (!grant) return json(400, { error: "invalid_grant" });
      return issue(grant, refresh);
    }
    return json(400, { error: "unsupported_grant_type" });
  }

  const fetch = (input: string | URL | Request, init?: RequestInit) =>
    handle(new Request(input, init));

  return {
    options,
    fetch,
    authorize,
    calls,
    revoked,
    seenSecrets,
    refreshTokens,
    accessTokens,
  };
}

export type FakeOAuthProvider = ReturnType<typeof startFakeOAuthProvider>;
