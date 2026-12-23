import { createPrivateKey, type KeyObject, sign } from "node:crypto";

import { err, ok, type Result } from "neverthrow";
import * as z from "zod";

import type { MintedType } from "@/server/integrations/minting";

const API_URL = "https://api.github.com";
const ACCOUNT_TIMEOUT_MS = 10_000;
const JWT_BACKDATE_SECONDS = 60;
const JWT_LIFETIME_SECONDS = 540;
const PEM = /^-----BEGIN ([A-Z ]+)-----(.+?)-----END \1-----$/s;

const NumericId = z.union([
  z.number().int().positive().transform(String),
  z
    .string()
    .trim()
    .regex(/^[1-9][0-9]*$/),
]);

const AppCredentialJson = z.object({
  appId: NumericId,
  installationId: NumericId,
  privateKey: z.string().trim().min(1),
});

const AccessToken = z.object({
  token: z.string().min(1),
  expires_at: z.iso.datetime(),
});
const App = z.object({ slug: z.string().min(1) });
const BotUser = z.object({ id: z.number().int().positive() });
const Installation = z.object({
  account: z.union([
    z
      .object({ login: z.string().min(1) })
      .transform((account) => account.login),
    z.object({ name: z.string().min(1) }).transform((account) => account.name),
  ]),
});
const GitHubError = z.object({ message: z.string() });

type AppCredential = {
  appId: string;
  installationId: string;
  key: KeyObject;
};

function isAppValue(value: string): boolean {
  return value.trim().startsWith("{");
}

function readJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

function pemLines(value: string): string {
  const text = value.trim().replaceAll("\\n", "\n");
  const match = PEM.exec(text);
  if (match === null) return text;
  const label = match[1] ?? "";
  const body = (match[2] ?? "").replaceAll(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) ?? [];
  return [
    `-----BEGIN ${label}-----`,
    ...lines,
    `-----END ${label}-----`,
    "",
  ].join("\n");
}

function parse(value: string): Result<AppCredential, string> {
  const data = readJson(value);
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return err("The GitHub App credential is not a JSON object.");
  }
  const parsed = AppCredentialJson.safeParse(data);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    return err(
      `The GitHub App credential has no valid ${typeof field === "string" ? field : "field"}.`,
    );
  }
  const { appId, installationId, privateKey } = parsed.data;
  let key: KeyObject;
  try {
    key = createPrivateKey(pemLines(privateKey));
  } catch {
    return err(
      "The privateKey of the GitHub App credential is not a valid PEM key.",
    );
  }
  if (key.asymmetricKeyType !== "rsa") {
    return err(
      "The privateKey of the GitHub App credential must be the app's RSA key.",
    );
  }
  return ok({ appId, installationId, key });
}

export function validateGithubAppCredential(value: string): boolean {
  return parse(value).isOk();
}

function base64url(value: string | Buffer): string {
  return Buffer.from(value).toString("base64url");
}

function appJwt(appId: string, key: KeyObject, now = Date.now()): string {
  const issuedAt = Math.floor(now / 1000) - JWT_BACKDATE_SECONDS;
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64url(
    JSON.stringify({
      iat: issuedAt,
      exp: issuedAt + JWT_LIFETIME_SECONDS,
      iss: appId,
    }),
  );
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), key);
  return `${header}.${payload}.${base64url(signature)}`;
}

async function call<T>(
  fetch: typeof globalThis.fetch,
  method: string,
  path: string,
  bearer: string,
  schema: z.ZodType<T>,
  body?: Record<string, unknown>,
): Promise<Result<T, string>> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers: {
        authorization: `Bearer ${bearer}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "agent-orchestrator",
      },
      redirect: "error",
    });
  } catch {
    return err(
      `Could not reach GitHub to mint the app token (${method} ${path}).`,
    );
  }
  let text: string;
  try {
    text = await response.text();
  } catch {
    return err(
      `Could not read GitHub's answer to ${method} ${path} while minting the app token.`,
    );
  }
  const data = readJson(text);
  if (!response.ok) {
    const parsed = GitHubError.safeParse(data);
    const message = parsed.success ? parsed.data.message : response.statusText;
    return err(
      `GitHub answered ${String(response.status)} to ${method} ${path} while minting the app token: ${message}`,
    );
  }
  const parsed = schema.safeParse(data);
  return parsed.success
    ? ok(parsed.data)
    : err(`GitHub answered ${method} ${path} with an unexpected body.`);
}

export async function mintGithubCommandToken(
  value: string,
  fetch: typeof globalThis.fetch,
  repository: string,
  authorized: () => Promise<boolean>,
): Promise<Result<string, string>> {
  const parsed = parse(value);
  if (parsed.isErr()) return err(parsed.error);
  const { appId, installationId, key } = parsed.value;
  const jwt = appJwt(appId, key);
  const installation = await call(
    fetch,
    "GET",
    `/repos/${repository}/installation`,
    jwt,
    z.object({ id: NumericId }),
  );
  if (installation.isErr() || installation.value.id !== installationId)
    return err("The repository does not belong to this installation.");
  if (!(await authorized()))
    return err("Command access changed before issuance.");
  const minted = await call(
    fetch,
    "POST",
    `/app/installations/${installationId}/access_tokens`,
    jwt,
    AccessToken.extend({
      repositories: z.array(z.object({ full_name: z.string() })),
    }),
    {
      repositories: [repository.split("/")[1]],
    },
  );
  if (minted.isErr()) return err(minted.error);
  const { token, repositories } = minted.value;
  if (
    repositories.length !== 1 ||
    repositories[0]?.full_name.toLowerCase() !== repository.toLowerCase()
  )
    return err("The issued token did not match the requested repository.");
  return ok(token);
}

export async function readGithubAppAccount(
  value: string,
  fetch: typeof globalThis.fetch,
): Promise<Result<string, string>> {
  const parsed = parse(value);
  if (parsed.isErr()) return err(parsed.error);
  const { appId, installationId, key } = parsed.value;
  const installation = await call(
    (input, init) =>
      fetch(input, {
        ...init,
        signal: AbortSignal.timeout(ACCOUNT_TIMEOUT_MS),
      }),
    "GET",
    `/app/installations/${installationId}`,
    appJwt(appId, key),
    Installation,
  );
  return installation.map(({ account }) => account);
}

export const githubAppMinted: MintedType = {
  name: "github_app",
  routingKey(value) {
    if (!isAppValue(value)) return undefined;
    const parsed = AppCredentialJson.shape.installationId.safeParse(
      (readJson(value) as { installationId?: unknown } | undefined)
        ?.installationId,
    );
    return parsed.success ? parsed.data : undefined;
  },
  async mint(value, fetch, previous) {
    const parsed = parse(value);
    if (parsed.isErr()) return err(parsed.error);
    const { appId, installationId, key } = parsed.value;
    let jwt: string;
    try {
      jwt = appJwt(appId, key);
    } catch {
      return err(
        "The privateKey of the GitHub App credential could not sign a token.",
      );
    }
    const minted = await call(
      fetch,
      "POST",
      `/app/installations/${installationId}/access_tokens`,
      jwt,
      AccessToken,
    );
    if (minted.isErr()) return err(minted.error);
    const { token } = minted.value;
    let account = previous?.account;
    if (account === undefined) {
      const app = await call(fetch, "GET", "/app", jwt, App);
      if (app.isErr()) return err(app.error);
      const login = `${app.value.slug}[bot]`;
      const bot = await call(
        fetch,
        "GET",
        `/users/${encodeURIComponent(login)}`,
        token,
        BotUser,
      );
      if (bot.isErr()) return err(bot.error);
      account = { id: bot.value.id, login };
    }
    return ok({
      token,
      expiresAt: new Date(minted.value.expires_at),
      account,
      routingKey: installationId,
    });
  },
};
