import { createPublicKey, type JsonWebKeyInput, verify } from "node:crypto";

import { err, ok, type Result } from "neverthrow";

export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
const CLOCK_SKEW_S = 300;
const KEYS_TTL_MS = 60 * 60_000;
const KEYS_RETRY_MS = 60_000;

type Jwk = JsonWebKeyInput["key"] & { kid?: string };

type PushFetch = (input: string, init?: RequestInit) => Promise<Response>;

export class GoogleKeys {
  #keys = new Map<string, Jwk>();
  #fetchedAt = 0;
  #loading: Promise<void> | undefined;

  constructor(private readonly fetch: () => PushFetch) {}

  async get(kid: string): Promise<Jwk | undefined> {
    const age = Date.now() - this.#fetchedAt;
    if (age > KEYS_TTL_MS || (!this.#keys.has(kid) && age > KEYS_RETRY_MS))
      await this.#load();
    return this.#keys.get(kid);
  }

  async #load(): Promise<void> {
    this.#loading ??= (async () => {
      try {
        const response = await this.fetch()(GOOGLE_CERTS_URL);
        if (!response.ok) return;
        const body = (await response.json()) as { keys?: Jwk[] };
        this.#keys = new Map(
          (body.keys ?? []).flatMap((key) =>
            typeof key.kid === "string" ? [[key.kid, key] as const] : [],
          ),
        );
        this.#fetchedAt = Date.now();
      } finally {
        this.#loading = undefined;
      }
    })();
    await this.#loading;
  }
}

function part(value: string | undefined): Record<string, unknown> | undefined {
  if (value === undefined) return undefined;
  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export async function verifyPushToken(
  authorization: string | null,
  expected: { audience: string; email: string },
  keys: GoogleKeys,
  now = Date.now(),
): Promise<Result<void, string>> {
  const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
  if (token === undefined) return err("The push had no bearer token.");
  const [rawHeader, rawPayload, signature] = token.split(".");
  const header = part(rawHeader);
  const payload = part(rawPayload);
  if (header === undefined || payload === undefined || signature === undefined)
    return err("The push token is not a JWT.");
  if (header["alg"] !== "RS256" || typeof header["kid"] !== "string")
    return err("The push token is not signed with RS256.");
  const jwk = await keys.get(header["kid"]);
  if (jwk === undefined) return err("The push token's signing key is unknown.");
  const valid = verify(
    "RSA-SHA256",
    Buffer.from(`${rawHeader ?? ""}.${rawPayload ?? ""}`),
    createPublicKey({ key: jwk, format: "jwk" }),
    Buffer.from(signature, "base64url"),
  );
  if (!valid) return err("The push token's signature is invalid.");
  if (!GOOGLE_ISSUERS.has(String(payload["iss"])))
    return err("The push token was not issued by Google.");
  const seconds = now / 1000;
  const exp = payload["exp"];
  if (typeof exp !== "number" || exp + CLOCK_SKEW_S < seconds)
    return err("The push token expired.");
  const iat = payload["iat"];
  if (typeof iat === "number" && iat - CLOCK_SKEW_S > seconds)
    return err("The push token was issued in the future.");
  if (payload["aud"] !== expected.audience)
    return err("The push token's audience is not this push endpoint.");
  const email = payload["email"];
  if (
    typeof email !== "string" ||
    email.toLowerCase() !== expected.email.toLowerCase()
  )
    return err(
      `The push was signed by ${typeof email === "string" ? email.slice(0, 200) : "no service account"} instead of the push service account.`,
    );
  if (payload["email_verified"] !== true)
    return err("The push token's email is not verified.");
  return ok(undefined);
}

export type GmailPush = { emailAddress: string; historyId: string };

export function parsePush(body: unknown): GmailPush | undefined {
  const data = (body as { message?: { data?: unknown } } | null)?.message?.data;
  if (typeof data !== "string") return undefined;
  const decoded = part(data);
  const emailAddress = decoded?.["emailAddress"];
  const historyId = decoded?.["historyId"];
  if (typeof emailAddress !== "string") return undefined;
  if (typeof historyId !== "string" && typeof historyId !== "number")
    return undefined;
  const id = String(historyId);
  if (!/^\d{1,20}$/.test(id)) return undefined;
  return { emailAddress, historyId: id };
}
