import { randomBytes, randomUUID } from "node:crypto";

import type { HttpHooks } from "@earendil-works/gondolin";
import type { Logger } from "pino";

const PREFIX = "ORCHESTRATOR_PLACEHOLDER_";
const PATTERN = new RegExp(`${PREFIX}[0-9a-f]{48}`, "g");
const MAX_LIFETIME_MS = 5 * 60_000;

export type PlaceholderGrant = {
  agentId: string;
  connectionId: string;
  token: string;
  hosts: readonly string[];
  headers: readonly string[];
  repositoryPath?: string;
  allowed: () => Promise<boolean>;
};

type Entry = PlaceholderGrant & {
  owner: string;
  callId: string;
  placeholder: string;
  expiresAt: number;
};

type IssuedPlaceholder = {
  value: string;
  callId: string;
  release: () => void;
};

type Outcome =
  | { kind: "none" }
  | { kind: "substitute"; entry: Entry }
  | { kind: "strip"; entry: Entry; reason: string }
  | { kind: "deny"; entry: Entry | undefined; reason: string };

export class PlaceholderRegistry {
  readonly #entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  public issue(owner: string, grant: PlaceholderGrant): IssuedPlaceholder {
    if (!grant.token || /[\r\n\0]/.test(grant.token))
      throw new Error("Invalid command credential.");
    const placeholder = `${PREFIX}${randomBytes(24).toString("hex")}`;
    const entry: Entry = {
      ...grant,
      hosts: grant.hosts.map((host) => host.toLowerCase()),
      headers: grant.headers.map((header) => header.toLowerCase()),
      owner,
      callId: randomUUID(),
      placeholder,
      expiresAt: this.now() + MAX_LIFETIME_MS,
    };
    this.#entries.set(placeholder, entry);
    return {
      value: placeholder,
      callId: entry.callId,
      release: () => {
        this.#entries.delete(placeholder);
      },
    };
  }

  public releaseOwner(owner: string): void {
    for (const [placeholder, entry] of this.#entries) {
      if (entry.owner === owner) this.#entries.delete(placeholder);
    }
  }

  public active(owner: string): number {
    let count = 0;
    for (const entry of this.#entries.values()) {
      if (entry.owner === owner && entry.expiresAt > this.now()) count++;
    }
    return count;
  }

  public hooks(owner: string, logger: Logger): HttpHooks {
    return {
      onRequest: async (request) => this.#onRequest(owner, logger, request),
    };
  }

  #live(owner: string, placeholder: string): Entry | undefined {
    const entry = this.#entries.get(placeholder);
    if (entry === undefined || entry.owner !== owner) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.#entries.delete(placeholder);
      return undefined;
    }
    return entry;
  }

  #tokens(owner: string): Entry[] {
    return [...this.#entries.values()].filter(
      (entry) => entry.owner === owner && entry.expiresAt > this.now(),
    );
  }

  async #onRequest(
    owner: string,
    logger: Logger,
    request: Request,
  ): Promise<Request | Response | undefined> {
    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return undefined;
    }
    const stripped = this.#stripTokens(owner, url, request.headers);
    const found = placeholdersIn(request, url);
    if (found.length === 0) {
      return stripped ? request : undefined;
    }
    const outcome = await this.#decide(owner, url, found);
    const log = (entry: Entry | undefined, result: string, reason?: string) => {
      // Logs IDs, method, host and a path with placeholders masked; never headers, query or body.
      // bearer:disable javascript_lang_logger_leak
      logger.info(
        {
          actorId: entry?.agentId,
          integrationId: entry?.connectionId,
          callId: entry?.callId,
          method: request.method,
          host: url.host,
          path: percentDecoded(url.pathname).replace(PATTERN, "[placeholder]"),
          outcome: result,
          ...(reason === undefined ? {} : { reason }),
        },
        "Integration placeholder request",
      );
    };
    switch (outcome.kind) {
      case "none":
        return stripped ? request : undefined;
      case "deny":
        log(outcome.entry, "denied", outcome.reason);
        return new Response(
          `Blocked by the orchestrator: ${outcome.reason}.\n`,
          {
            status: 403,
            headers: { "content-type": "text/plain; charset=utf-8" },
          },
        );
      case "strip":
        log(outcome.entry, "stripped", outcome.reason);
        removePlaceholderHeaders(request.headers);
        return request;
      case "substitute": {
        const { entry } = outcome;
        log(entry, "allowed");
        substitute(request.headers, entry);
        return request;
      }
    }
  }

  async #decide(owner: string, url: URL, found: Found[]): Promise<Outcome> {
    const entries: Entry[] = [];
    for (const item of found) {
      const entry = this.#live(owner, item.placeholder);
      if (entry === undefined)
        return {
          kind: "deny",
          entry: undefined,
          reason: "the command that issued this credential has ended",
        };
      if (!entries.includes(entry)) entries.push(entry);
    }
    const [entry] = entries;
    if (entry === undefined) return { kind: "none" };
    if (entries.length > 1)
      return {
        kind: "deny",
        entry,
        reason: "a request may carry the credential of one command only",
      };
    if (found.some((item) => item.where !== "header"))
      return {
        kind: "deny",
        entry,
        reason: "credentials are only substituted in request headers",
      };
    const origin = originProblem(entry, url);
    if (origin !== undefined) return { kind: "strip", entry, reason: origin };
    if (
      found.some(
        (item) =>
          item.where === "header" && !entry.headers.includes(item.header),
      )
    )
      return {
        kind: "deny",
        entry,
        reason: "credentials are only substituted in the authentication header",
      };
    if (!(await entry.allowed())) {
      this.#entries.delete(entry.placeholder);
      return {
        kind: "deny",
        entry,
        reason: "command access to this connection was revoked or changed",
      };
    }
    if (this.#live(owner, entry.placeholder) === undefined)
      return {
        kind: "deny",
        entry,
        reason: "the command that issued this credential has ended",
      };
    return { kind: "substitute", entry };
  }

  #stripTokens(owner: string, url: URL, headers: Headers): boolean {
    let stripped = false;
    for (const entry of this.#tokens(owner)) {
      if (originProblem(entry, url) === undefined) continue;
      const names: string[] = [];
      headers.forEach((value, name) => {
        if (containsToken(value, entry.token)) names.push(name);
      });
      for (const name of names) {
        headers.delete(name);
        stripped = true;
      }
    }
    return stripped;
  }
}

type Found =
  | { placeholder: string; where: "header"; header: string }
  | { placeholder: string; where: "url" };

function placeholdersIn(request: Request, url: URL): Found[] {
  const found: Found[] = [];
  request.headers.forEach((value, name) => {
    for (const placeholder of headerPlaceholders(value)) {
      found.push({ placeholder, where: "header", header: name.toLowerCase() });
    }
  });
  for (const placeholder of matches(percentDecoded(url.href))) {
    found.push({ placeholder, where: "url" });
  }
  return found;
}

function headerPlaceholders(value: string): string[] {
  const direct = matches(value);
  const basic = decodeBasic(value);
  return basic === undefined ? direct : [...direct, ...matches(basic.decoded)];
}

function matches(text: string): string[] {
  return [...text.matchAll(PATTERN)].map((match) => match[0]);
}

function percentDecoded(text: string): string {
  return text.replace(/%([0-9a-f]{2})/gi, (_match, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

function decodeBasic(
  value: string,
): { scheme: string; decoded: string } | undefined {
  const match = /^(basic)\s+([A-Za-z0-9+/=]+)\s*$/i.exec(value);
  if (match === null) return undefined;
  const [, scheme = "Basic", encoded = ""] = match;
  return { scheme, decoded: Buffer.from(encoded, "base64").toString("utf8") };
}

function originProblem(entry: Entry, url: URL): string | undefined {
  if (url.protocol !== "https:") return "credentials are only sent over HTTPS";
  if (url.port !== "" && url.port !== "443")
    return "credentials are only sent to port 443";
  const host = url.hostname.toLowerCase();
  if (!entry.hosts.includes(host))
    return "the connection does not allow this host";
  if (host === "github.com" && entry.repositoryPath !== undefined) {
    const path = url.pathname.toLowerCase();
    const base = `/${entry.repositoryPath.toLowerCase()}`;
    const inside = [base, `${base}.git`].some(
      (prefix) => path === prefix || path.startsWith(`${prefix}/`),
    );
    if (!inside) return "the command may only reach its own repository";
  }
  return undefined;
}

function substitute(headers: Headers, entry: Entry): void {
  const updates: [string, string][] = [];
  headers.forEach((value, name) => {
    if (!value.includes(entry.placeholder) && decodeBasic(value) === undefined)
      return;
    const basic = decodeBasic(value);
    if (basic !== undefined && basic.decoded.includes(entry.placeholder)) {
      const decoded = basic.decoded.replaceAll(entry.placeholder, entry.token);
      updates.push([
        name,
        `${basic.scheme} ${Buffer.from(decoded, "utf8").toString("base64")}`,
      ]);
      return;
    }
    if (value.includes(entry.placeholder))
      updates.push([name, value.replaceAll(entry.placeholder, entry.token)]);
  });
  for (const [name, value] of updates) headers.set(name, value);
}

function removePlaceholderHeaders(headers: Headers): void {
  const names: string[] = [];
  headers.forEach((value, name) => {
    if (headerPlaceholders(value).length > 0) names.push(name);
  });
  for (const name of names) headers.delete(name);
}

function containsToken(value: string, token: string): boolean {
  if (value.includes(token)) return true;
  const basic = decodeBasic(value);
  return basic !== undefined && basic.decoded.includes(token);
}
