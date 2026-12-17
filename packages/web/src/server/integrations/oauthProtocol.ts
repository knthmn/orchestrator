import { createHash, randomBytes } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

import type {
  OAuthClientAuth,
  OAuthEndpoints,
  OAuthParameter,
} from "@/definitions/oauth.defn";

export type OAuthFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type OAuthClient = {
  clientId: string;
  clientSecret: string | null;
  clientAuth: OAuthClientAuth;
};

export type TokenSet = {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  scope: string[] | null;
  idToken: string | null;
};

export type TokenError =
  | { type: "rejected"; code: string }
  | { type: "failed"; message: string };

const RESPONSE_LIMIT = 1_000_000;
const TIMEOUT_MS = 15_000;

export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(value: string): string {
  return createHash("sha256").update(value).digest("base64url");
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function splitScopes(value: string): string[] {
  return [...new Set(value.split(/\s+/).filter((scope) => scope !== ""))];
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > RESPONSE_LIMIT) throw new Error("Response too large");
  return JSON.parse(text) as unknown;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    // Checks that an endpoint URL uses https and has no fragment, not a secret comparison.
    // bearer:disable javascript_lang_observable_timing
    return url.protocol === "https:" && url.hash === "" ? url.href : null;
  } catch {
    return null;
  }
}

function sameIssuer(a: string, b: string): boolean {
  return a.replace(/\/+$/, "") === b.replace(/\/+$/, "");
}

export async function discover(
  fetch: OAuthFetch,
  issuerUrl: string,
): Promise<Result<OAuthEndpoints, string>> {
  const issuer = new URL(issuerUrl);
  const path = issuer.pathname.replace(/\/+$/, "");
  const candidates = [
    `${issuer.origin}${path}/.well-known/openid-configuration`,
    `${issuer.origin}/.well-known/oauth-authorization-server${path}`,
  ];
  for (const candidate of candidates) {
    try {
      const response = await fetch(candidate, {
        headers: { accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) continue;
      const body = record(await readJson(response));
      if (
        !body ||
        typeof body["issuer"] !== "string" ||
        !sameIssuer(body["issuer"], issuerUrl)
      )
        continue;
      const endpoints = {
        authorizationEndpoint: httpsUrl(body["authorization_endpoint"]),
        tokenEndpoint: httpsUrl(body["token_endpoint"]),
        revocationEndpoint: httpsUrl(body["revocation_endpoint"]),
        userinfoEndpoint: httpsUrl(body["userinfo_endpoint"]),
      };
      if (endpoints.authorizationEndpoint && endpoints.tokenEndpoint)
        return ok(endpoints);
    } catch {
      continue;
    }
  }
  return err(
    "Discovery failed for this issuer. Enter the endpoints under Advanced.",
  );
}

export function authorizationUrl(input: {
  endpoint: string;
  clientId: string;
  redirectUri: string;
  scopes: string;
  state: string;
  nonce: string | null;
  challenge: string | null;
  extraParameters: OAuthParameter[];
}): string {
  const url = new URL(input.endpoint);
  const reserved = new Set([
    "response_type",
    "client_id",
    "redirect_uri",
    "scope",
    "state",
    "nonce",
    "code_challenge",
    "code_challenge_method",
  ]);
  for (const { name, value } of input.extraParameters)
    if (!reserved.has(name)) url.searchParams.set(name, value);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  if (input.scopes !== "") url.searchParams.set("scope", input.scopes);
  url.searchParams.set("state", input.state);
  if (input.nonce !== null) url.searchParams.set("nonce", input.nonce);
  if (input.challenge !== null) {
    url.searchParams.set("code_challenge", input.challenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.href;
}

function clientRequest(
  client: OAuthClient,
  parameters: Record<string, string>,
): { headers: Record<string, string>; body: URLSearchParams } {
  const body = new URLSearchParams(parameters);
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/x-www-form-urlencoded",
  };
  if (client.clientAuth === "header" && client.clientSecret !== null) {
    const encode = (value: string) =>
      encodeURIComponent(value).replaceAll("%20", "+");
    headers["authorization"] = `Basic ${Buffer.from(
      `${encode(client.clientId)}:${encode(client.clientSecret)}`,
    ).toString("base64")}`;
  } else {
    body.set("client_id", client.clientId);
    if (client.clientAuth === "body" && client.clientSecret !== null)
      body.set("client_secret", client.clientSecret);
  }
  return { headers, body };
}

export async function requestTokens(
  fetch: OAuthFetch,
  endpoint: string,
  client: OAuthClient,
  parameters: Record<string, string>,
): Promise<Result<TokenSet, TokenError>> {
  let body: Record<string, unknown> | undefined;
  let status: number;
  try {
    const request = clientRequest(client, parameters);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    body = record(await readJson(response).catch(() => undefined));
  } catch {
    return err({
      type: "failed",
      message: "The provider could not be reached.",
    });
  }
  const code = body?.["error"];
  if (typeof code === "string" && /^[\w.-]{1,100}$/.test(code))
    return err({ type: "rejected", code });
  if (status < 200 || status >= 300 || !body)
    return err({
      type: "failed",
      message: `The provider answered with status ${String(status)}.`,
    });
  const accessToken = body["access_token"];
  // Checks that the token response has a non-empty access token string, not a secret comparison.
  // bearer:disable javascript_lang_observable_timing
  if (typeof accessToken !== "string" || accessToken === "")
    return err({
      type: "failed",
      message: "The provider returned no access token.",
    });
  const refreshToken = body["refresh_token"];
  const expiresIn = Number(body["expires_in"]);
  const scope = body["scope"];
  const idToken = body["id_token"];
  return ok({
    accessToken,
    refreshToken:
      // Checks that the token response has a non-empty refresh token string, not a secret comparison.
      // bearer:disable javascript_lang_observable_timing
      typeof refreshToken === "string" && refreshToken !== ""
        ? refreshToken
        : null,
    expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : null,
    scope: typeof scope === "string" ? splitScopes(scope) : null,
    // Checks the type of the ID token field in the token response, not a secret comparison.
    // bearer:disable javascript_lang_observable_timing
    idToken: typeof idToken === "string" ? idToken : null,
  });
}

export async function revokeToken(
  fetch: OAuthFetch,
  endpoint: string,
  client: OAuthClient,
  token: string,
  hint: "refresh_token" | "access_token",
): Promise<boolean> {
  try {
    const request = clientRequest(client, { token, token_type_hint: hint });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

function field(source: Record<string, unknown>, path: string): unknown {
  let current: unknown = source;
  for (const part of path.split(".")) current = record(current)?.[part];
  return current;
}

function identityValue(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value))
    return String(value);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.length > 200 ? undefined : trimmed;
}

export type AccountIdentity = { id: string; label: string };

export function idTokenIdentity(
  idToken: string | null,
  expected: { clientId: string; issuer: string | null; nonce: string },
  fields: { id: string; label: string },
): Result<AccountIdentity, string> {
  if (idToken === null) return err("The provider returned no ID token.");
  let claims: Record<string, unknown> | undefined;
  try {
    const payload = idToken.split(".")[1] ?? "";
    claims = record(
      JSON.parse(Buffer.from(payload, "base64url").toString("utf8")),
    );
  } catch {
    claims = undefined;
  }
  if (!claims) return err("The provider returned an unreadable ID token.");
  const audience = claims["aud"];
  const audiences = Array.isArray(audience) ? audience : [audience];
  const issuer = claims["iss"];
  const expires = claims["exp"];
  if (
    !audiences.includes(expected.clientId) ||
    claims["nonce"] !== expected.nonce ||
    (expected.issuer !== null &&
      (typeof issuer !== "string" || !sameIssuer(issuer, expected.issuer))) ||
    (typeof expires === "number" && expires * 1000 < Date.now() - 60_000)
  )
    return err("The ID token does not match this sign-in.");
  return accountIdentity(claims, fields);
}

export async function userinfoIdentity(
  fetch: OAuthFetch,
  endpoint: string | null,
  accessToken: string,
  fields: { id: string; label: string },
): Promise<Result<AccountIdentity, string>> {
  if (endpoint === null) return err("The app has no userinfo endpoint.");
  try {
    const response = await fetch(endpoint, {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = response.ok ? record(await readJson(response)) : undefined;
    if (!body) return err("The account could not be looked up.");
    return accountIdentity(body, fields);
  } catch {
    return err("The account could not be looked up.");
  }
}

function accountIdentity(
  source: Record<string, unknown>,
  fields: { id: string; label: string },
): Result<AccountIdentity, string> {
  const id = identityValue(field(source, fields.id));
  if (id === undefined)
    return err(`The account has no ${fields.id} value to identify it.`);
  return ok({
    id,
    label: identityValue(field(source, fields.label)) ?? id,
  });
}
